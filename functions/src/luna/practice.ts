/**
 * A stand-in for Claude, used only by the local emulators when no API key is
 * set. It lets the chat be tried end to end without spending credits: it picks
 * one real lookup from keywords in the question and reads back what it found.
 * It does not understand language and is never bundled into a live answer path.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { Model, ModelRequest } from "./run";

type Msg = Anthropic.Beta.BetaMessage;
const usage = { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const message = (content: unknown[], stop_reason: string): Msg =>
  ({ id: "msg_practice", type: "message", role: "assistant", model: "practice", content, stop_reason, stop_sequence: null, usage }) as unknown as Msg;

function lastText(request: ModelRequest): string {
  const last = request.messages[request.messages.length - 1];
  return typeof last.content === "string" ? last.content : "";
}
function toolResults(request: ModelRequest): string[] {
  const last = request.messages[request.messages.length - 1];
  if (!Array.isArray(last.content)) return [];
  return last.content.flatMap((b) => (b.type === "tool_result" && typeof b.content === "string" ? [b.content] : []));
}

function pick(question: string, today: string, has: (name: string) => boolean): { name: string; input: object } | null {
  const q = question.toLowerCase();
  const month = today.slice(0, 7);
  if (/low|stock|reorder|inventory|running out/.test(q) && has("get_stock")) return { name: "get_stock", input: { show: /out of/.test(q) ? "out" : "low", search: null } };
  if (/ship|waiting|fulfil/.test(q) && has("list_orders")) return { name: "list_orders", input: { status: "paid", channel: null, from: null, to: null, limit: 10 } };
  if (/best|sold most|top|popular/.test(q) && has("get_best_sellers")) return { name: "get_best_sellers", input: { from: `${month}-01`, to: today } };
  if (/coming up|deadline|due|upcoming|renew/.test(q) && has("get_coming_up")) return { name: "get_coming_up", input: { days: 30 } };
  if (/expense|spend|spent/.test(q) && has("list_ledger_entries")) return { name: "list_ledger_entries", input: { from: `${month}-01`, to: today, type: "expense", limit: 10 } };
  if (has("get_money_summary")) return { name: "get_money_summary", input: { period: month } };
  if (has("list_orders")) return { name: "list_orders", input: { status: null, channel: null, from: null, to: null, limit: 5 } };
  return null;
}

function describe(json: string): string {
  let data: Record<string, unknown>;
  try { data = JSON.parse(json); } catch { return "I couldn't read what came back."; }
  if (typeof data.kept === "string") return `For ${data.period}: sales ${data.sales}, platform fees ${data.platform_fees}, expenses ${data.expenses}, kept ${data.kept} ${data.currency}, across ${data.orders} orders.`;
  const list = (key: string, line: (x: Record<string, unknown>) => string, none: string) => {
    const rows = (data[key] as Record<string, unknown>[]) ?? [];
    return rows.length ? rows.slice(0, 6).map((r) => `- ${line(r)}`).join("\n") : none;
  };
  if (Array.isArray(data.items) && "count" in data) return list("items", (i) => `${i.name}: ${i.on_hand} on hand`, "Nothing matches.");
  if (Array.isArray(data.items)) return list("items", (i) => `${i.name}: ${i.units} sold`, "No sales in that range.");
  if (Array.isArray(data.orders)) return list("orders", (o) => `${o.customer}, ${o.total} (${o.status}, ${o.date})`, "No orders match.");
  if (Array.isArray(data.entries)) return list("entries", (e) => `${e.date}: ${e.what ?? e.type}, ${e.amount}`, "No entries in that range.");
  if (Array.isArray(data.partner_deliverables)) return list("partner_deliverables", (d) => `${d.what}, due ${d.due}`, "Nothing due.");
  return "I looked, but have nothing to report.";
}

const NOTICE = "[Practice mode: no Claude key is set, so this is a scripted reply, not a real answer.]";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Made-up events for "Find events", so the screen can be tried without a key or a real search. */
function practiceEvents(request: ModelRequest): Msg {
  const today = /Today is (\d{4}-\d{2}-\d{2})/.exec(lastText(request))?.[1] ?? new Date().toISOString().slice(0, 10);
  const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const url = (n: number) => `https://example.com/practice-event-${n}`;
  const blank = { end_day: null, start_time: null, end_time: null, date_note: null, booth_fee: null, apply_by: null, vendors: "unknown", summary: null };
  const events = [
    { ...blank, name: "Practice Craft Fair", location: "Town Hall, Sampleville", start_day: day(20), start_time: "10:00", end_time: "16:00", booth_fee: "$60", apply_by: day(10), vendors: "open", summary: "A made-up event. Practice mode does not search the web.", url: url(1) },
    { ...blank, name: "Practice Weekend Market", location: "Main Street, Sampleville", start_day: day(34), end_day: day(35), vendors: "closed", summary: "Another made-up event, over two days.", url: url(2) },
    { ...blank, name: "Practice Makers Night", location: "Sampleville", start_day: null, date_note: "Usually the first Friday of the month", url: url(3) },
  ];
  return message([
    { type: "web_search_tool_result", tool_use_id: "srvtoolu_practice", content: events.map((e) => ({ type: "web_search_result", url: e.url, title: e.name, encrypted_content: "", page_age: null })) },
    { type: "tool_use", id: "toolu_practice_events", name: "report_events", input: { place: "Sampleville (practice mode)", events } },
  ], "tool_use");
}

export function practiceModel(): Model {
  return {
    async stream(request, onText) {
      if ((request.tools ?? []).some((t) => "name" in t && t.name === "report_events")) { await pause(1200); return practiceEvents(request); }
      const results = toolResults(request);
      const say = async (text: string) => {
        for (const word of text.split(/(?<=\s)/)) { onText(word); await pause(12); }
        return message([{ type: "text", text }], "end_turn");
      };
      if (results.length > 0) return say(`${NOTICE}\n\n${results.map(describe).join("\n\n")}`);
      const question = lastText(request);
      const today = /today is \w+ (\d{4}-\d{2}-\d{2})/.exec(question)?.[1] ?? new Date().toISOString().slice(0, 10);
      const names = new Set((request.tools ?? []).map((t) => ("name" in t ? t.name : "")));
      const call = pick(question.split("\n\n").slice(1).join("\n\n"), today, (n) => names.has(n));
      await pause(300);
      if (!call) return say(`${NOTICE}\n\nI have nothing I can look up for that.`);
      return message([{ type: "tool_use", id: `toolu_practice_${Date.now()}`, name: call.name, input: call.input }], "tool_use");
    },
  };
}
