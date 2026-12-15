/**
 * The assistant, tested without Claude: lookups run against the Firestore
 * emulator, and a scripted stand-in plays the model so the conversation loop,
 * limits and bookkeeping can be checked exactly.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { summarize } from "@sbm/schema";
import { AskError, handleAsk } from "../src/luna/ask";
import { systemPrompt } from "../src/luna/prompt";
import { MAX_ROUNDS, buildRequest, runTurn, type Model, type ModelRequest } from "../src/luna/run";
import { toolsFor, type ToolContext } from "../src/luna/tools";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
let db: Firestore;
const A = `luna-a-${Date.now()}`;
const B = `luna-b-${Date.now()}`;
const at = (iso: string) => Timestamp.fromDate(new Date(iso));
const audit = { createdAt: at("2026-12-01T00:00:00Z"), updatedAt: at("2026-12-01T00:00:00Z"), createdBy: "t", updatedBy: "t" };
const NOW = new Date("2026-12-15T20:00:00Z");
const ctx = (role: ToolContext["role"] = "owner", businessId = A): ToolContext =>
  ({ db, businessId, role, currency: "USD", timezone: "America/Los_Angeles", today: "2026-12-15" });
const call = async (role: ToolContext["role"], name: string, input: unknown, businessId = A) => {
  const r = await toolsFor(role).run(ctx(role, businessId), name, input);
  return { ...r, data: r.isError ? null : JSON.parse(r.content) };
};

type Msg = Anthropic.Beta.BetaMessage;
const reply = (content: unknown[], stop_reason: string, usage = { input_tokens: 100, output_tokens: 20 }): Msg =>
  ({ id: "m", type: "message", role: "assistant", model: "test", content, stop_reason, stop_sequence: null, usage }) as unknown as Msg;
const says = (text: string) => reply([{ type: "text", text }], "end_turn");
const uses = (...calls: { id: string; name: string; input: unknown }[]) => reply(calls.map((c) => ({ type: "tool_use", ...c })), "tool_use");
/** A model that replays a fixed script and records every request it was sent. */
function scripted(...script: (Msg | Error)[]) {
  const requests: ModelRequest[] = [];
  const model: Model = {
    async stream(request, onText) {
      requests.push(structuredClone(request));
      const next = script.shift();
      if (!next) throw new Error("script ran out");
      if (next instanceof Error) throw next;
      for (const b of next.content) if (b.type === "text") onText(b.text);
      return next;
    },
  };
  return { model, requests };
}

beforeAll(async () => {
  if (!getApps().length) initializeApp({ projectId: "demo-sbm" });
  db = getFirestore();
  for (const [b, total] of [[A, 2400], [B, 99900]] as const) {
    const root = `businesses/${b}`;
    await db.doc(root).set({ name: b === A ? "Pin Shop" : "Other Shop", currency: "USD", timezone: "America/Los_Angeles", ownerUid: `owner-${b}`,
      assistant: { name: "Luna", tone: "warm", ...(b === A ? { monthlyQuestionLimit: 50 } : {}) }, ...audit });
    await db.doc(`${root}/members/owner-${b}`).set({ role: "owner", ...audit });
    const entries = [
      { type: "income" as const, amount: total, orderId: "o1", channel: "etsy" },
      { type: "fee" as const, amount: 100 }, { type: "expense" as const, amount: 700, categoryId: "mat" }, { type: "expense" as const, amount: 300, categoryId: "gone" },
    ];
    await db.doc(`${root}/categories/mat`).set({ name: "Materials", kind: "expense", ...audit });
    await db.doc(`${root}/stats/month_2026-12`).set({ period: "month", key: "2026-12", currency: "USD", ...summarize(entries) });
    await db.doc(`${root}/stats/daily_2026-12-05`).set({ period: "daily", key: "2026-12-05", currency: "USD", ...summarize(entries) });
    await db.doc(`${root}/orders/o1`).set({ channel: "etsy", status: "paid", currency: "USD", total, fees: 100, customerName: b === A ? "Avery Alder" : "Secret Customer", placedAt: at("2026-12-05T20:00:00Z"), ...audit });
    await db.doc(`${root}/orders/o1/lines/1`).set({ name: "Corgi pin", quantity: 2, unitPrice: total / 2, ...audit });
    await db.doc(`${root}/orders/o2`).set({ channel: "market", status: "open", currency: "USD", total: 500, customerName: "Unpaid Person", placedAt: at("2026-12-10T20:00:00Z"), ...audit });
    await db.doc(`${root}/orders/o2/lines/1`).set({ name: "Pug pin", quantity: 9, unitPrice: 55, ...audit });
    await db.doc(`${root}/products/p1`).set({ name: "Corgi pin", status: "active", ...audit });
    await db.doc(`${root}/products/p2`).set({ name: "Old pin", status: "archived", ...audit });
    await db.doc(`${root}/variants/v1`).set({ productId: "p1", sku: "PIN-1", price: 1200, currency: "USD", ...audit });
    await db.doc(`${root}/variants/v2`).set({ productId: "p2", sku: "OLD-1", price: 1200, currency: "USD", ...audit });
    await db.doc(`${root}/stockLevels/v1_s`).set({ variantId: "v1", locationId: "s", quantity: 3, reorderPoint: 8, ...audit });
    await db.doc(`${root}/transactions/e1`).set({ type: "expense", amount: 700, currency: "USD", date: "2026-12-04", description: "Enamel run", categoryId: "mat", ...audit });
    // The bookkeeping functions are running too and will recompute the totals above from
    // the ledger, so the ledger must add up to the same numbers or this suite would race them.
    await db.doc(`${root}/transactions/e2`).set({ type: "expense", amount: 300, currency: "USD", date: "2026-12-04", description: "Old supplies", categoryId: "gone", ...audit });
    await db.doc(`${root}/legalDocs/l1`).set({ title: "Seller permit", type: "permit", expiresOn: "2026-12-30", ...audit });
    await db.doc(`${root}/partnerships/ps/deliverables/d1`).set({ businessId: b, title: "Send donation", owedBy: "us", done: false, dueOn: "2026-12-10", ...audit });
  }
  await db.doc(`businesses/${A}/members/staff`).set({ role: "staff", ...audit });
  await db.doc(`businesses/${A}/members/viewer`).set({ role: "viewer", ...audit });
});

describe("lookups", () => {
  it("money summary reports the stored totals with category names", async () => {
    const { data } = await call("owner", "get_money_summary", { period: "2026-12" });
    expect(data).toMatchObject({ sales: "24.00", platform_fees: "1.00", expenses: "10.00", kept: "13.00", orders: 1, sales_by_channel: { etsy: { sales: "24.00", orders: 1 } } });
    expect(data.expenses_by_category).toEqual({ Materials: "7.00", Uncategorised: "3.00" }); // deleted category folds in
    expect(data.note).toMatch(/in progress/);
    expect((await call("owner", "get_money_summary", { period: "2026" })).data).toMatchObject({ sales: "24.00", kept: "13.00" });
    expect((await call("owner", "get_money_summary", { period: "2025-03" })).data).toMatchObject({ sales: "0.00", orders: 0 });
  });
  it("orders can be filtered, and dates follow the business's time zone", async () => {
    expect((await call("staff", "list_orders", { status: "paid", channel: null, from: null, to: null, limit: 10 })).data.orders).toEqual([
      { id: "o1", date: "2026-12-05", customer: "Avery Alder", channel: "etsy", status: "paid", total: "24.00" }]);
    const ranged = await call("staff", "list_orders", { status: null, channel: null, from: "2026-12-06", to: "2026-12-31", limit: 10 });
    expect(ranged.data.orders.map((o: { id: string }) => o.id)).toEqual(["o2"]);
    expect((await call("staff", "get_order", { order_id: "o1" })).data).toMatchObject({ total: "24.00", items: [{ name: "Corgi pin", quantity: 2, price_each: "12.00" }] });
    expect((await call("staff", "get_order", { order_id: "nope" })).data).toEqual({ error: "No order with that id." });
  });
  it("stock flags low items and leaves out archived products", async () => {
    const { data } = await call("viewer", "get_stock", { show: "low", search: null });
    expect(data.items).toEqual([{ name: "Corgi pin", sku: "PIN-1", on_hand: 3, reorder_at: 8, state: "low", price: "12.00" }]);
    expect((await call("viewer", "get_stock", { show: "all", search: "old" })).data.count).toBe(0);
  });
  it("best sellers counts only real sales", async () => {
    const { data } = await call("staff", "get_best_sellers", { from: "2026-12-01", to: "2026-12-31" });
    expect(data).toMatchObject({ orders_counted: 1, items: [{ name: "Corgi pin", units: 2, sales: "24.00" }] }); // the unpaid order's 9 pugs are not counted
  });
  it("coming up includes overdue work, and legal documents only for staff", async () => {
    const owner = (await call("owner", "get_coming_up", { days: 30 })).data;
    expect(owner.partner_deliverables).toEqual([{ what: "Send donation", due: "2026-12-10", owed_by: "the business", overdue: true }]);
    expect(owner.legal_renewals).toEqual([{ document: "Seller permit", expires: "2026-12-30", expired: false }]);
    expect((await call("viewer", "get_coming_up", { days: 30 })).data.legal_renewals).toBe("not available to this person");
  });
  it("viewers are not given money tools at all", async () => {
    const names = toolsFor("viewer").definitions.map((t) => t.name);
    expect(names).not.toContain("get_money_summary");
    expect(names).not.toContain("list_ledger_entries");
    expect(names).not.toContain("get_daily_sales");
    expect(await call("viewer", "get_money_summary", { period: "2026-12" })).toMatchObject({ isError: true });
    expect(toolsFor("staff").definitions.map((t) => t.name)).toContain("get_money_summary");
  });
  it("a tool can only ever see the caller's business", async () => {
    const mine = JSON.stringify([
      (await call("owner", "list_orders", { status: null, channel: null, from: null, to: null, limit: 25 })).data,
      (await call("owner", "get_money_summary", { period: "2026-12" })).data,
      (await call("owner", "get_coming_up", { days: 120 })).data,
    ]);
    expect(mine).not.toContain("Secret Customer");
    expect(mine).not.toContain("999.00");
    // There is no input through which a business id could be supplied.
    for (const t of toolsFor("owner").definitions) expect(JSON.stringify(t.input_schema)).not.toMatch(/business/i);
    expect(await call("owner", "get_order", { order_id: `../../${B}/orders/o1` })).toMatchObject({ isError: true });
  });
  it("bad input becomes an error the model can read, not a crash", async () => {
    expect(await call("owner", "get_money_summary", { period: "December" })).toMatchObject({ isError: true });
    expect(await call("owner", "list_orders", { status: "paid", channel: null, from: null, to: null, limit: 5000 })).toMatchObject({ isError: true });
    expect(await call("owner", "no_such_tool", {})).toMatchObject({ isError: true });
  });
});

describe("conversation loop", () => {
  const persona = { name: "Luna", tone: "warm", businessName: "Pin Shop" };
  const run = (model: Model, role: ToolContext["role"] = "owner", history: { role: "user" | "assistant"; text: string }[] = []) =>
    runTurn({ model, ctx: ctx(role), persona, history, question: "How did December go?" });

  it("runs the lookups the model asks for and returns its answer", async () => {
    const { model, requests } = scripted(
      uses({ id: "t1", name: "get_money_summary", input: { period: "2026-12" } }, { id: "t2", name: "get_stock", input: { show: "low", search: null } }),
      says("You kept $13.00 in December."),
    );
    const out = await run(model);
    expect(out).toMatchObject({ status: "done", text: "You kept $13.00 in December.", lookups: ["Checked the money for 2026-12", "Checked what's running low"] });
    expect(out.usage).toMatchObject({ inputTokens: 200, outputTokens: 40 });
    // Second request: the assistant turn handed back unchanged, then both results in ONE user message.
    const sent = requests[1].messages;
    expect(sent).toHaveLength(3);
    expect(sent[1]).toMatchObject({ role: "assistant", content: [{ type: "tool_use", id: "t1" }, { type: "tool_use", id: "t2" }] });
    const results = sent[2].content as { type: string; tool_use_id: string; content: string }[];
    expect(results.map((r) => [r.type, r.tool_use_id])).toEqual([["tool_result", "t1"], ["tool_result", "t2"]]);
    expect(JSON.parse(results[0].content).kept).toBe("13.00");
  });
  it("never runs tools from a refused turn", async () => {
    const { model, requests } = scripted(reply([{ type: "tool_use", id: "t1", name: "get_stock", input: { show: "low" } }], "refusal"));
    expect(await run(model)).toMatchObject({ status: "refused", lookups: [] });
    expect(requests).toHaveLength(1);
  });
  it("stops after a fixed number of rounds", async () => {
    const loop = Array.from({ length: MAX_ROUNDS + 3 }, (_, i) => uses({ id: `t${i}`, name: "get_stock", input: { show: "all", search: null } }));
    const { model, requests } = scripted(...loop);
    expect(await run(model)).toMatchObject({ status: "too_many_steps" });
    expect(requests).toHaveLength(MAX_ROUNDS);
  });
  it("reports a cut-off answer as cut off", async () => {
    expect(await run(scripted(reply([{ type: "text", text: "So far" }], "max_tokens")).model)).toMatchObject({ status: "cut_off", text: "So far" });
  });
  it("a tool the person may not use comes back as an error, not data", async () => {
    const { model, requests } = scripted(uses({ id: "t1", name: "get_money_summary", input: { period: "2026-12" } }), says("I can't see that."));
    await run(model, "viewer");
    const result = (requests[1].messages[2].content as { is_error?: boolean; content: string }[])[0];
    expect(result.is_error).toBe(true);
    expect(result.content).not.toContain("13.00");
  });
  it("keeps the cacheable part of the request identical between questions", async () => {
    const a = buildRequest(persona, "owner", [{ role: "user", content: "one" }]);
    const b = buildRequest(persona, "owner", [{ role: "user", content: "two" }]);
    expect(JSON.stringify([a.system, a.tools])).toBe(JSON.stringify([b.system, b.tools]));
    expect(systemPrompt(persona)).not.toMatch(/\d{4}-\d{2}-\d{2}/); // no dates in the standing instructions
    expect(a).toMatchObject({ model: "claude-opus-5-5", thinking: { type: "adaptive" }, output_config: { effort: "low" }, fallbacks: "default" });
    expect(a.tools!.every((t) => "strict" in t && t.strict === true)).toBe(true);
  });
  it("sends earlier turns and puts today's date with the question", async () => {
    const { model, requests } = scripted(says("ok"));
    await run(model, "staff", [{ role: "user", text: "hi" }, { role: "assistant", text: "hello" }]);
    const m = requests[0].messages;
    expect(m.slice(0, 2)).toEqual([{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }]);
    expect(m[2].content).toMatch(/today is Tuesday 2026-12-15[\s\S]*a staff member[\s\S]*How did December go\?/);
  });
});

describe("asking from the app", () => {
  let n = 0;
  const thread = () => `thread-${Date.now()}-${n++}`;
  const ask = (model: Model | null, uid: string | undefined, data: object, businessId = A) =>
    handleAsk(db, model, { uid, name: "Olive Owner" }, { businessId, ...data }, NOW);
  const messages = async (threadId: string, businessId = A) =>
    (await db.collection(`businesses/${businessId}/assistantThreads/${threadId}/messages`).orderBy("createdAt").get()).docs.map((d) => d.data());
  const usage = async (businessId = A) => (await db.doc(`businesses/${businessId}/assistantUsage/2026-12`).get()).data();

  it("stores the question and the answer, and counts the usage", async () => {
    const threadId = thread();
    const { model } = scripted(uses({ id: "t1", name: "get_money_summary", input: { period: "2026-12" } }), says("You kept $13.00."));
    await ask(model, `owner-${A}`, { threadId, text: "  How did December go?  " });
    const [q, a] = await messages(threadId);
    expect(q).toMatchObject({ role: "user", text: "How did December go?", ownerUid: `owner-${A}` });
    expect(a).toMatchObject({ role: "assistant", status: "done", text: "You kept $13.00.", toolSummaries: ["Checked the money for 2026-12"], ownerUid: `owner-${A}` });
    expect(await usage()).toMatchObject({ month: "2026-12", questions: 1, inputTokens: 200, outputTokens: 40 });
    const t = (await db.doc(`businesses/${A}/assistantThreads/${threadId}`).get()).data()!;
    expect(t).toMatchObject({ ownerUid: `owner-${A}`, title: "How did December go?" });
    expect(t.pendingSince).toBeUndefined();
  });
  it("a follow-up carries the earlier conversation", async () => {
    const threadId = thread();
    await ask(scripted(says("First answer.")).model, `owner-${A}`, { threadId, text: "First question" });
    const second = scripted(says("Second answer."));
    await handleAsk(db, second.model, { uid: `owner-${A}` }, { businessId: A, threadId, text: "And then?" }, new Date(NOW.getTime() + 60_000));
    expect(second.requests[0].messages.slice(0, 2)).toEqual([{ role: "user", content: "First question" }, { role: "assistant", content: "First answer." }]);
    expect(await messages(threadId)).toHaveLength(4);
  });
  it("refuses people who are not in the business, without saying whether it exists", async () => {
    const outsider = ask(scripted().model, `owner-${B}`, { threadId: thread(), text: "hi" });
    await expect(outsider).rejects.toMatchObject({ code: "permission-denied" });
    await expect(ask(scripted().model, `owner-${A}`, { threadId: thread(), text: "hi" }, "no-such-business")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(ask(scripted().model, undefined, { threadId: thread(), text: "hi" })).rejects.toMatchObject({ code: "unauthenticated" });
  });
  it("refuses to continue someone else's conversation", async () => {
    const threadId = thread();
    await ask(scripted(says("Private.")).model, `owner-${A}`, { threadId, text: "Mine" });
    await expect(ask(scripted().model, "staff", { threadId, text: "Let me in" })).rejects.toMatchObject({ code: "permission-denied" });
    expect(await messages(threadId)).toHaveLength(2);
  });
  it("rejects empty, oversized and malformed questions before spending anything", async () => {
    const before = (await usage())!.questions;
    for (const bad of [{ threadId: thread(), text: "   " }, { threadId: thread(), text: "x".repeat(2001) }, { threadId: "a/b", text: "hi" }, { text: "hi" }]) {
      await expect(ask(scripted().model, `owner-${A}`, bad)).rejects.toBeInstanceOf(AskError);
    }
    expect((await usage())!.questions).toBe(before);
  });
  it("turns a model failure into a message the person can read, and frees the conversation", async () => {
    const threadId = thread();
    await ask(scripted(new Error("boom")).model, `owner-${A}`, { threadId, text: "Will this work?" });
    const [, a] = await messages(threadId);
    expect(a).toMatchObject({ status: "error", error: expect.stringMatching(/couldn't answer/) });
    await handleAsk(db, scripted(says("Yes.")).model, { uid: `owner-${A}` }, { businessId: A, threadId, text: "Again?" }, new Date(NOW.getTime() + 1000));
    expect((await messages(threadId)).at(-1)).toMatchObject({ status: "done", text: "Yes." });
  });
  it("blocks a second question while the first is still being answered", async () => {
    const threadId = thread();
    let release!: () => void;
    const slow: Model = { stream: () => new Promise((resolve) => { release = () => resolve(says("Done.")); }) };
    const first = ask(slow, `owner-${B}`, { threadId, text: "Slow one" }, B);
    await new Promise((r) => setTimeout(r, 400));
    await expect(ask(scripted().model, `owner-${B}`, { threadId, text: "Impatient" }, B)).rejects.toMatchObject({ code: "resource-exhausted" });
    release();
    await first;
  });
  it("stops at the business's monthly limit", async () => {
    const C = `luna-c-${Date.now()}`;
    await db.doc(`businesses/${C}`).set({ name: "Tiny", currency: "USD", timezone: "UTC", ownerUid: "c", assistant: { monthlyQuestionLimit: 2 }, ...audit });
    await db.doc(`businesses/${C}/members/c`).set({ role: "owner", ...audit });
    const before = (await usage())!.questions;
    for (let i = 0; i < 2; i++) await ask(scripted(says("ok")).model, "c", { threadId: thread(), text: "filler" }, C);
    const denied = ask(scripted().model, "c", { threadId: thread(), text: "One more?" }, C);
    await expect(denied).rejects.toMatchObject({ code: "resource-exhausted", message: expect.stringMatching(/2 assistant questions/) });
    expect((await usage(C))!.questions).toBe(2);
    expect((await usage())!.questions).toBe(before); // another business's allowance is untouched
  });
  it("says so when no key is configured", async () => {
    await expect(ask(null, `owner-${B}`, { threadId: thread(), text: "hi" }, B)).rejects.toMatchObject({ code: "failed-precondition" });
  });
});
