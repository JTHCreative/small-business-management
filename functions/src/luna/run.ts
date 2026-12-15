/**
 * One question to the assistant: send it with the conversation so far, run
 * whatever lookups the model asks for, and return the reply. No Firestore
 * writes and no HTTP here, so it can be tested with a stand-in model.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { systemPrompt, turnContext, type Persona } from "./prompt";
import { toolsFor, type ToolContext } from "./tools";

export const MODEL = "claude-opus-5-5";
/** A question should need a handful of lookups. This stops a runaway loop from burning credits. */
export const MAX_ROUNDS = 6;
const MAX_TOKENS = 8000;

type BetaMessage = Anthropic.Beta.BetaMessage;
type BetaMessageParam = Anthropic.Beta.BetaMessageParam;
export type ModelRequest = Anthropic.Beta.MessageCreateParamsNonStreaming;
/** The one thing this module needs from the Claude client, so tests can supply their own. */
export type Model = { stream(request: ModelRequest, onText: (delta: string) => void): Promise<BetaMessage> };

export type Usage = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
export type Outcome = {
  text: string;
  /** done: a normal answer. Anything else explains why the answer is missing or cut short. */
  status: "done" | "refused" | "cut_off" | "too_many_steps";
  lookups: string[];
  usage: Usage;
};
export type Turn = { role: "user" | "assistant"; text: string };

export function buildRequest(persona: Persona, role: ToolContext["role"], messages: BetaMessageParam[]): ModelRequest {
  return {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    // Thinking is always on for this model; effort is the control. Lookups and
    // short answers do well at low effort, which also keeps each question cheap.
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    // If the model declines for a safety-policy reason, let the API retry on
    // its default fallback model instead of failing the question.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    // The system prompt and tool list are identical for every question from
    // this business and role, so let the API cache them.
    cache_control: { type: "ephemeral" },
    system: systemPrompt(persona),
    tools: toolsFor(role).definitions,
    messages,
  };
}

export async function runTurn(opts: {
  model: Model; ctx: ToolContext; persona: Persona; history: Turn[]; question: string; askerName?: string;
  onText?: (soFar: string) => void; onLookup?: (summary: string) => void;
}): Promise<Outcome> {
  const { model, ctx, persona } = opts;
  const tools = toolsFor(ctx.role);
  const weekday = new Date(`${ctx.today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const context = turnContext({ today: ctx.today, weekday, timezone: ctx.timezone, currency: ctx.currency, role: ctx.role, askerName: opts.askerName });

  // Earlier turns are replayed as plain text. Thinking blocks are not stored
  // between questions, so there is nothing here that has to be kept unedited.
  const messages: BetaMessageParam[] = [
    ...opts.history.map((t) => ({ role: t.role, content: t.text })),
    { role: "user", content: `${context}\n\n${opts.question}` },
  ];
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const lookups: string[] = [];
  let text = "";

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let roundText = "";
    const message = await model.stream(buildRequest(persona, ctx.role, messages), (delta) => {
      roundText += delta;
      opts.onText?.(text + roundText);
    });
    usage.inputTokens += message.usage.input_tokens;
    usage.outputTokens += message.usage.output_tokens;
    usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
    usage.cacheWriteTokens += message.usage.cache_creation_input_tokens ?? 0;
    // Use the final message's own text, not the deltas, as the record of what was said.
    text += message.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");

    // A refusal can cut a tool call off mid-input, so never run that turn's tools.
    if (message.stop_reason === "refusal") return { text, status: "refused", lookups, usage };
    if (message.stop_reason === "max_tokens") return { text, status: "cut_off", lookups, usage };
    const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (message.stop_reason !== "tool_use" || calls.length === 0) return { text, status: "done", lookups, usage };

    // Hand the assistant turn back exactly as received, then every result in one user message.
    messages.push({ role: "assistant", content: message.content });
    // Lookups run together; results and their summaries keep the order the model asked in.
    const ran = await Promise.all(calls.map((call) => tools.run(ctx, call.name, call.input)));
    const results = calls.map((call, i) => {
      const r = ran[i];
      if (r.summary && !lookups.includes(r.summary)) { lookups.push(r.summary); opts.onLookup?.(r.summary); }
      return { type: "tool_result" as const, tool_use_id: call.id, content: r.content, is_error: r.isError || undefined };
    });
    messages.push({ role: "user", content: results });
    if (text) text += "\n\n";
  }
  return { text: text.trim(), status: "too_many_steps", lookups, usage };
}

/** Wrap the real client. Streaming keeps long replies from hitting HTTP timeouts and lets the app show words as they arrive. */
export function claudeModel(client: Anthropic): Model {
  return {
    async stream(request, onText) {
      const stream = client.beta.messages.stream(request);
      stream.on("text", onText);
      return stream.finalMessage();
    },
  };
}
