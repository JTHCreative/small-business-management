/** "Find events", tested without Claude: a scripted stand-in plays the model. */
import { beforeAll, describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { MAX_SEARCHES, handleFindEvents } from "../src/luna/findEvents";
import { practiceModel } from "../src/luna/practice";
import type { Model, ModelRequest } from "../src/luna/run";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
let db: Firestore;
const B = `find-${Date.now()}`;
const NOW = new Date("2026-12-23T20:00:00Z");
const ask = { businessId: B, place: "97201", miles: 25, months: 3 };

type Msg = Anthropic.Beta.BetaMessage;
const msg = (content: unknown[], stop_reason: string, searches = 0, extra: object = {}): Msg =>
  ({ content, stop_reason, usage: { input_tokens: 100, output_tokens: 20, server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 } }, ...extra }) as unknown as Msg;
const results = (...urls: string[]) => ({ type: "web_search_tool_result", tool_use_id: "s", content: urls.map((url) => ({ type: "web_search_result", url, title: "t", encrypted_content: "x", page_age: null })) });
const event = (over: object = {}) => ({ name: "Winter Fair", location: "Hall", start_day: "2027-01-09", end_day: null, start_time: "10:00", end_time: null, date_note: null,
  booth_fee: "$50", apply_by: null, vendors: "open", summary: null, url: "https://fair.example/winter", ...over });
const report = (...events: object[]) => ({ type: "tool_use", id: "r", name: "report_events", input: { place: "Portland, Oregon", events } });
function scripted(...script: (Msg | Error)[]) {
  const requests: ModelRequest[] = [];
  const model: Model = { async stream(r) {
    requests.push(structuredClone(r));
    const next = script.shift();
    if (!next) throw new Error("script ran out");
    if (next instanceof Error) throw next;
    return next;
  } };
  return { model, requests };
}
const usage = async (b = B) => (await db.doc(`businesses/${b}/assistantUsage/2026-12`).get()).data();

beforeAll(async () => {
  if (!getApps().length) initializeApp({ projectId: "demo-sbm" });
  db = getFirestore();
  for (const [b, monthlyQuestionLimit] of [[B, 100], [`${B}-full`, 0]] as const) {
    await db.doc(`businesses/${b}`).set({ name: "Secret Pin Shop", currency: "USD", timezone: "America/Los_Angeles", ownerUid: "o", assistant: { monthlyQuestionLimit } });
    for (const role of ["owner", "staff", "viewer"]) await db.doc(`businesses/${b}/members/${role}`).set({ role });
  }
});

describe("finding events", () => {
  it("returns what was reported, and counts the question, words and searches", async () => {
    const before = await usage();
    const { model, requests } = scripted(msg([results("https://www.fair.example/winter/"), report(event())], "tool_use", 3));
    const r = await handleFindEvents(db, model, "staff", ask, NOW);
    expect(r).toEqual({ place: "Portland, Oregon", events: [{ name: "Winter Fair", location: "Hall", startDay: "2027-01-09", endDay: null, startTime: "10:00", endTime: null,
      dateNote: null, boothFee: "$50", applyBy: null, vendors: "open", summary: null, url: "https://fair.example/winter" }] });
    const after = await usage();
    expect(after?.questions).toBe((before?.questions ?? 0) + 1);
    expect(after).toMatchObject({ webSearches: (before?.webSearches ?? 0) + 3, inputTokens: (before?.inputTokens ?? 0) + 100 });
    const sent = JSON.stringify(requests[0]);
    expect(sent).toContain("between 2026-12-23 and 2027-03-23");
    expect(sent).not.toContain("Secret Pin Shop"); // nothing about the business leaves with the search
    expect(requests[0].tools?.[0]).toMatchObject({ name: "web_search", max_uses: MAX_SEARCHES });
  });
  it("drops invented links, past events and repeats, and never passes on a bad date", async () => {
    const { model } = scripted(msg([results("https://fair.example/winter"), report(
      event({ name: "Later", start_day: "2027-02-30" }), event(), event(),
      event({ name: "Invented", url: "https://made-up.example/x" }), event({ name: "Script", url: "javascript:alert(1)" }),
      event({ name: "Over", start_day: "2026-12-01" }), event({ name: "Still on", start_day: "2026-12-20", end_day: "2026-12-24", start_time: "25:00" }),
    )], "tool_use"));
    const { events } = await handleFindEvents(db, model, "owner", ask, NOW);
    expect(events.map((e) => [e.name, e.startDay, e.startTime])).toEqual([["Still on", "2026-12-20", null], ["Winter Fair", "2027-01-09", "10:00"], ["Later", null, "10:00"]]);
  });
  it("resumes a paused search unchanged, remembering earlier results", async () => {
    const paused = [results("https://fair.example/winter")];
    const { model, requests } = scripted(msg(paused, "pause_turn", 2, { container: { id: "c1" } }), msg([report(event())], "tool_use", 1));
    expect((await handleFindEvents(db, model, "owner", ask, NOW)).events).toHaveLength(1);
    expect(requests[1].messages.at(-1)).toEqual({ role: "assistant", content: paused });
    expect(requests[1].tools).toEqual(requests[0].tools);
    expect(requests[1].container).toBe("c1");
  });
  it("an empty list is an answer; no report, a cut-off report or a failed search is not", async () => {
    const run = (m: Msg) => handleFindEvents(db, scripted(m).model, "owner", ask, NOW);
    expect((await run(msg([results(), report()], "tool_use"))).events).toEqual([]);
    await expect(run(msg([{ type: "text", text: "Sorry" }], "end_turn"))).rejects.toMatchObject({ code: "aborted" });
    await expect(run(msg([results("https://fair.example/winter"), report(event())], "max_tokens"))).rejects.toMatchObject({ code: "aborted" });
    await expect(run(msg([{ type: "web_search_tool_result", content: { error_code: "unavailable" } }, report()], "tool_use"))).rejects.toThrow(/web search isn't working/);
  });
  it("still records what a search cost when it fails half way", async () => {
    const before = (await usage())?.webSearches ?? 0;
    const { model } = scripted(msg([results()], "pause_turn", 4), new Error("boom"));
    await expect(handleFindEvents(db, model, "owner", ask, NOW)).rejects.toMatchObject({ code: "aborted" });
    expect((await usage())?.webSearches).toBe(before + 4);
  });
  it("says what to check when Claude turns the request down", async () => {
    const refused = new Anthropic.BadRequestError(400, undefined, "web search is not enabled", new Headers());
    await expect(handleFindEvents(db, scripted(refused).model, "owner", ask, NOW)).rejects.toThrow(/web search is allowed/);
  });
  it("only for owners and staff, within the monthly limit, with sensible input", async () => {
    const none = scripted();
    const run = (uid: string | undefined, data: object, model: Model | null = none.model) => handleFindEvents(db, model, uid, data, NOW);
    await expect(run(undefined, ask)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(run("viewer", ask)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(run("stranger", ask)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(run("owner", { ...ask, place: " " })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(run("owner", { ...ask, miles: 5000 })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(run("owner", { ...ask, businessId: `${B}-full` })).rejects.toMatchObject({ code: "resource-exhausted" });
    await expect(run("owner", ask, null)).rejects.toMatchObject({ code: "failed-precondition" });
    expect(none.requests).toHaveLength(0);
  });
  it("practice mode gives sample events", async () => {
    const { events } = await handleFindEvents(db, practiceModel(), "owner", ask, NOW);
    expect(events.map((e) => e.startDay)).toEqual(["2027-01-12", "2027-01-26", null]);
  });
});
