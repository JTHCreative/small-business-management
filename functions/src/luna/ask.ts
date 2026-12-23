/**
 * Handles one question from the app: checks the person may ask, records the
 * question, runs the assistant, and writes the reply into Firestore as it
 * arrives so every device watching the conversation sees it appear.
 */
import Anthropic from "@anthropic-ai/sdk";
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { z } from "zod";
import { ASSISTANT_DEFAULT_MONTHLY_LIMIT, ASSISTANT_MAX_QUESTION, localDay, type Role } from "@sbm/schema";
import { runTurn, type Model, type Turn, type Usage } from "./run";

/** Thrown for problems the person can act on. `code` maps onto the callable error codes. */
export class AskError extends Error {
  constructor(public code: "unauthenticated" | "invalid-argument" | "permission-denied" | "resource-exhausted" | "failed-precondition" | "aborted", message: string) {
    super(message);
  }
}

const Input = z.object({
  businessId: z.string().min(1).max(200).regex(/^[^/]+$/),
  threadId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  text: z.string().trim().min(1).max(ASSISTANT_MAX_QUESTION),
});

const HISTORY_TURNS = 16;
/** A question still marked in progress after this long is treated as abandoned. */
const STALE_MS = 4 * 60_000;
const WRITE_EVERY_MS = 350;

export function friendly(error: unknown, otherwise = "Something went wrong and I couldn't answer that. Try asking again."): string {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return "I'm not connected properly. An owner needs to check the assistant's API key.";
  }
  if (error instanceof Anthropic.RateLimitError) return "I'm getting a lot of questions right now. Try again in a minute.";
  if (error instanceof Anthropic.APIConnectionError) return "I couldn't reach my brain just now. Try again in a moment.";
  if (error instanceof Anthropic.APIError && (error.status ?? 0) >= 500) return "Something went wrong on my side. Try again in a moment.";
  return otherwise;
}

export async function handleAsk(
  db: Firestore, model: Model | null, caller: { uid: string | undefined; name?: string }, data: unknown, now: Date = new Date(),
): Promise<{ threadId: string }> {
  if (!caller.uid) throw new AskError("unauthenticated", "Sign in to ask a question.");
  const parsed = Input.safeParse(data);
  if (!parsed.success) {
    const tooLong = typeof (data as { text?: unknown })?.text === "string" && (data as { text: string }).text.length > ASSISTANT_MAX_QUESTION;
    throw new AskError("invalid-argument", tooLong ? `Keep questions under ${ASSISTANT_MAX_QUESTION} characters.` : "That question couldn't be read.");
  }
  const { businessId, threadId, text } = parsed.data;
  const uid = caller.uid;
  const root = `businesses/${businessId}`;

  const [member, business] = await db.getAll(db.doc(`${root}/members/${uid}`), db.doc(root));
  // Same answer whether the business is missing or the person is not in it.
  if (!member.exists || !business.exists) throw new AskError("permission-denied", "You don't have access to this business.");
  if (!model) throw new AskError("failed-precondition", "The assistant isn't set up yet. An owner needs to add its API key.");
  const role = member.get("role") as Role;
  const assistant = (business.get("assistant") ?? {}) as { name?: string; tone?: string; monthlyQuestionLimit?: number };
  const timezone = (business.get("timezone") as string) || "UTC";
  const currency = (business.get("currency") as string) || "USD";
  const today = localDay(now, timezone);
  const limit = assistant.monthlyQuestionLimit ?? ASSISTANT_DEFAULT_MONTHLY_LIMIT;

  const threadRef = db.doc(`${root}/assistantThreads/${threadId}`);
  const usageRef = db.doc(`${root}/assistantUsage/${today.slice(0, 7)}`);
  const at = Timestamp.fromDate(now);
  const userRef = threadRef.collection("messages").doc();
  const replyRef = threadRef.collection("messages").doc();

  // Reserve the question in one transaction: it checks ownership, the monthly
  // limit and that no other question is in flight, so two taps cannot both get through.
  await db.runTransaction(async (tx) => {
    const [thread, usage] = await Promise.all([tx.get(threadRef), tx.get(usageRef)]);
    if (thread.exists && thread.get("ownerUid") !== uid) throw new AskError("permission-denied", "That conversation belongs to someone else.");
    const pending = thread.get("pendingSince") as Timestamp | undefined;
    if (pending && now.getTime() - pending.toMillis() < STALE_MS) throw new AskError("resource-exhausted", "I'm still answering your last question.");
    if (((usage.get("questions") as number) ?? 0) >= limit) {
      throw new AskError("resource-exhausted", `This business has used its ${limit} assistant questions for the month. An owner can raise the limit in Settings.`);
    }
    if (thread.exists) tx.update(threadRef, { pendingSince: at, lastActivityAt: at });
    else tx.set(threadRef, { ownerUid: uid, title: text.slice(0, 80), createdAt: at, lastActivityAt: at, pendingSince: at });
    tx.set(usageRef, { month: today.slice(0, 7), questions: FieldValue.increment(1), inputTokens: FieldValue.increment(0), outputTokens: FieldValue.increment(0),
      cacheReadTokens: FieldValue.increment(0), cacheWriteTokens: FieldValue.increment(0), updatedAt: at }, { merge: true });
    tx.set(userRef, { ownerUid: uid, role: "user", text, createdAt: at });
    tx.set(replyRef, { ownerUid: uid, role: "assistant", text: "", status: "thinking", createdAt: Timestamp.fromMillis(at.toMillis() + 1) });
  });

  const earlier = await threadRef.collection("messages").where("createdAt", "<", at).orderBy("createdAt", "desc").limit(HISTORY_TURNS).get();
  const history: Turn[] = earlier.docs.reverse()
    .filter((d) => d.get("text") && (d.get("role") === "user" || d.get("status") === "done"))
    .map((d) => ({ role: d.get("role") as Turn["role"], text: d.get("text") as string }));
  // The API needs the conversation to start with the person, not the assistant.
  while (history[0]?.role === "assistant") history.shift();

  // Write the reply as it grows, but not on every word: Firestore writes cost money too.
  let latest = "", written = "", lookups: string[] = [], lastWrite = 0, writing: Promise<unknown> = Promise.resolve();
  const flush = (force = false) => {
    const t = Date.now();
    if (!force && (t - lastWrite < WRITE_EVERY_MS || latest === written)) return;
    lastWrite = t;
    written = latest;
    writing = writing.then(() => replyRef.update({ text: latest, status: latest ? "writing" : "thinking", toolSummaries: lookups })).catch(() => undefined);
  };

  let usage: Usage | null = null;
  try {
    const outcome = await runTurn({
      model, ctx: { db, businessId, role, currency, timezone, today },
      persona: { name: assistant.name || "the assistant", tone: assistant.tone, businessName: (business.get("name") as string) || "this business" },
      history, question: text, askerName: caller.name,
      onText: (soFar) => { latest = soFar; flush(); },
      onLookup: (summary) => { lookups = [...lookups, summary]; flush(true); },
    });
    usage = outcome.usage;
    await writing;
    const body = outcome.text.trim();
    if (outcome.status === "refused" || !body) {
      await replyRef.update({ text: body, status: "error", toolSummaries: outcome.lookups,
        error: outcome.status === "refused" ? "I can't help with that one." : "I couldn't put an answer together. Try asking in a different way." });
    } else {
      const note = outcome.status === "cut_off" ? "\n\n(My answer was cut short. Ask me to continue.)"
        : outcome.status === "too_many_steps" ? "\n\n(I stopped looking things up to keep this quick. Ask a narrower question for more.)" : "";
      await replyRef.update({ text: body + note, status: "done", toolSummaries: outcome.lookups });
    }
  } catch (error) {
    console.error("assistant question failed", error);
    await writing;
    await replyRef.update({ status: "error", error: friendly(error), toolSummaries: lookups });
  } finally {
    const u = usage ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    await Promise.all([
      threadRef.update({ pendingSince: FieldValue.delete(), lastActivityAt: FieldValue.serverTimestamp() }),
      usageRef.set({ inputTokens: FieldValue.increment(u.inputTokens), outputTokens: FieldValue.increment(u.outputTokens),
        cacheReadTokens: FieldValue.increment(u.cacheReadTokens), cacheWriteTokens: FieldValue.increment(u.cacheWriteTokens),
        updatedAt: FieldValue.serverTimestamp() }, { merge: true }),
    ]).catch((e) => console.error("assistant bookkeeping failed", e));
  }
  return { threadId };
}
