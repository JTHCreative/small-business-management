/**
 * The Etsy connector against a pretend Etsy (no network) and the real
 * Firestore emulator, where the ledger functions run on what it writes.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { open } from "../src/square/crypto";
import { ConnectError } from "../src/square/connect";
import { cents, isInPerson, mapReceipt, previewRow, receiptStatus, type EtsyReceipt } from "../src/etsy/map";
import { etsySettingsPath, etsyTokenPath, runEtsySync, type EtsyConfig } from "../src/etsy/sync";
import { disconnectEtsy, etsySignatureValid, finishEtsyConnect, handleEtsyWebhook, startEtsyConnect } from "../src/etsy/connect";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";

// ------------------------------------------------------------------ pretend Etsy

const usd = (amount: number) => ({ amount, divisor: 100, currency_code: "USD" });
const ts = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

type World = { receipts: EtsyReceipt[]; fees: Record<number, number>; tokenForms: Record<string, string>[]; calls: string[]; refuseRefresh: boolean; challenge?: string };

function freshWorld(): World {
  return {
    receipts: [
      { receipt_id: 1001, status: "paid", is_paid: true, is_shipped: false, payment_method: "cc", buyer_user_id: 501, buyer_email: "avery@example.com",
        name: "Avery Buyer", first_line: "1 Sample Street", zip: "90001", created_timestamp: ts("2026-12-10T18:00:00Z"), updated_timestamp: ts("2026-12-10T18:00:00Z"),
        grandtotal: usd(2650), subtotal: usd(2400), total_shipping_cost: usd(250), total_tax_cost: usd(0),
        transactions: [{ transaction_id: 9001, title: "Moon pin", quantity: 2, price: usd(1200), sku: "MOON-1", variations: [{ formatted_name: "Finish", formatted_value: "Gold" }] }] },
      // Sold in person at a market through Square: no address, paid "other".
      { receipt_id: 1002, status: "completed", is_paid: true, is_shipped: true, payment_method: "other", buyer_user_id: 0, name: "",
        created_timestamp: ts("2026-12-11T18:00:00Z"), updated_timestamp: ts("2026-12-11T18:00:00Z"), grandtotal: usd(1500),
        transactions: [{ transaction_id: 9002, title: "Pin board", quantity: 1, price: usd(1500) }] },
      { receipt_id: 1003, status: "completed", is_paid: true, is_shipped: true, payment_method: "paypal", buyer_user_id: 502, name: "Blake Buyer",
        first_line: "2 Sample Road", created_timestamp: ts("2026-12-12T18:00:00Z"), updated_timestamp: ts("2026-12-13T18:00:00Z"),
        grandtotal: usd(4000), refunds: [{ amount: usd(1000) }],
        transactions: [{ transaction_id: 9003, title: "Board", quantity: 1, price: usd(4000) }] },
      { receipt_id: 1004, status: "canceled", is_paid: false, payment_method: "cc", buyer_user_id: 503, name: "Casey Buyer", first_line: "3 Sample Way",
        created_timestamp: ts("2026-12-12T20:00:00Z"), updated_timestamp: ts("2026-12-12T21:00:00Z"), grandtotal: usd(1200),
        transactions: [{ transaction_id: 9004, title: "Moon pin", quantity: 1, price: usd(1200) }] },
    ],
    fees: { 1001: 150, 1002: 20, 1003: 220 },
    tokenForms: [], calls: [], refuseRefresh: false,
  };
}
let world = freshWorld();

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  world.calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
  if (url.pathname === "/v3/public/oauth/token") {
    const form = Object.fromEntries(new URLSearchParams(String(init?.body)));
    world.tokenForms.push(form);
    if (form.grant_type === "authorization_code") {
      const ok = form.code === "good-code" && createHash("sha256").update(form.code_verifier ?? "").digest("base64url") === world.challenge;
      if (!ok) return json(400, { error: "invalid_grant" });
    }
    if (form.grant_type === "refresh_token" && world.refuseRefresh) return json(400, { error: "invalid_grant", error_description: "refresh token expired" });
    return json(200, { access_token: `42.access-${world.tokenForms.length}`, refresh_token: `42.refresh-${world.tokenForms.length}`, expires_in: 3600, token_type: "Bearer" });
  }
  const headers = new Headers(init?.headers);
  if (headers.get("x-api-key") !== "ks:ss" || !headers.get("authorization")?.startsWith("Bearer 42.")) return json(401, { error: "invalid api key or token" });
  if (url.pathname === "/v3/application/users/42/shops") return json(200, { shop_id: 777, shop_name: "JK Test Shop" });
  let m = url.pathname.match(/^\/v3\/application\/shops\/777\/receipts\/(\d+)\/payments$/);
  if (m) { const fee = world.fees[Number(m[1])]; return fee === undefined ? json(404, { error: "no payment" }) : json(200, { results: [{ amount_fees: usd(fee) }] }); }
  m = url.pathname.match(/^\/v3\/application\/shops\/777\/receipts\/(\d+)$/);
  if (m) { const r = world.receipts.find((x) => x.receipt_id === Number(m![1])); return r ? json(200, r) : json(404, { error: "not found" }); }
  if (url.pathname === "/v3/application/shops/777/receipts") {
    const since = Number(url.searchParams.get("min_last_modified") ?? 0);
    const all = world.receipts.filter((r) => (r.updated_timestamp ?? 0) >= since);
    const offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 25);
    return json(200, { count: all.length, results: all.slice(offset, offset + limit) });
  }
  return json(404, { error: `unknown ${url.pathname}` });
}) as typeof fetch;

// ------------------------------------------------------------------ setup

let db: Firestore;
const KEY = randomBytes(32).toString("base64");
const cfg: EtsyConfig = { keystring: "ks", sharedSecret: "ss", tokenKey: KEY, redirectUri: "https://app.example.com/api/etsy/oauth-callback", fetch: fakeFetch };
const NOW = () => new Date("2026-12-15T12:00:00Z");
const audit = { createdAt: Timestamp.now(), updatedAt: Timestamp.now(), createdBy: "t", updatedBy: "t" };
let B = "";
const root = () => `businesses/${B}`;
const get = async (path: string) => (await db.doc(path).get()).data();
async function settle<T>(read: () => Promise<T>, done: (v: T) => boolean, label: string): Promise<T> {
  const deadline = Date.now() + 30_000;
  let last: T | undefined;
  while (Date.now() < deadline) { last = await read(); if (done(last)) return last; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error(`Timed out waiting for: ${label}. Last value: ${JSON.stringify(last)}`);
}

async function newBusiness() {
  B = `et-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await db.doc(root()).set({ name: "Etsy test", currency: "USD", timezone: "America/Los_Angeles", ownerUid: "own", ...audit });
  await db.doc(`${root()}/members/own`).set({ role: "owner", ...audit });
  await db.doc(`${root()}/members/staff`).set({ role: "staff", ...audit });
  await db.doc(`${root()}/variants/v-moon`).set({ productId: "p-moon", sku: "MOON-1", price: 1200, currency: "USD", ...audit });
}
async function connect(): Promise<string> {
  const { url } = await startEtsyConnect(db, cfg, B, "own");
  const u = new URL(url);
  world.challenge = u.searchParams.get("code_challenge")!;
  return finishEtsyConnect(db, cfg, "https://app.example.com", { code: "good-code", state: u.searchParams.get("state")! });
}
const RULE = { paymentMethods: ["other"], noShippingAddress: true };
const startImporting = () => db.doc(etsySettingsPath(B)).set({ importEnabled: true, inPersonRule: RULE }, { merge: true });

beforeAll(() => { initializeApp({ projectId: "demo-sbm" }); db = getFirestore(); });
beforeEach(async () => { world = freshWorld(); await newBusiness(); await db.doc("etsyShops/777").delete(); });

// ------------------------------------------------------------------ pure pieces

describe("etsy mapping", () => {
  it("turns Etsy money (amount ÷ divisor) into cents", () => {
    expect(cents(usd(2650))).toBe(2650);
    expect(cents({ amount: 265, divisor: 10 })).toBe(2650);
    expect(cents(undefined)).toBe(0);
  });
  it("maps statuses, with refunds lowering the total", () => {
    expect(receiptStatus({ receipt_id: 1, status: "canceled" }, 100, 0)).toBe("cancelled");
    expect(receiptStatus({ receipt_id: 1, status: "fully refunded" }, 0, 100)).toBe("refunded");
    expect(receiptStatus({ receipt_id: 1, status: "paid", is_paid: true }, 100, 0)).toBe("paid");
    expect(receiptStatus({ receipt_id: 1, status: "paid", is_paid: true, is_shipped: true }, 100, 0)).toBe("shipped");
    expect(receiptStatus({ receipt_id: 1, status: "completed" }, 100, 0)).toBe("completed");
    expect(receiptStatus({ receipt_id: 1, status: "open" }, 100, 0)).toBe("open");
    const r = mapReceipt(freshWorld().receipts[2], "USD", [{ amount_fees: usd(220) }]);
    expect(r.data).toMatchObject({ status: "completed", total: 3000, fees: 220, channel: "etsy", source: "etsy", externalId: "1003" });
  });
  it("the live shop's rule: paid 'other' with no shipment", () => {
    const live = { paymentMethods: ["other"], noShipments: true };
    const [online, inPerson] = freshWorld().receipts;
    expect(isInPerson({ ...inPerson, first_line: "Etsy fills an address in" }, live)).toBe(true);
    expect(isInPerson({ ...inPerson, shipments: [{}] }, live)).toBe(false);
    expect(isInPerson({ ...online, payment_method: "cc", shipments: [] }, live)).toBe(false); // online, not shipped yet
  });
  it("an in-person rule matches only when every condition holds; no rule matches nothing", () => {
    const [online, inPerson] = freshWorld().receipts;
    expect(isInPerson(inPerson, undefined)).toBe(false);
    expect(isInPerson(inPerson, {})).toBe(false);
    expect(isInPerson(inPerson, RULE)).toBe(true);
    expect(isInPerson(online, RULE)).toBe(false);
    expect(isInPerson({ ...online, payment_method: "other" }, RULE)).toBe(false); // has an address
  });
  it("the look-first summary holds nothing personal", () => {
    const row = JSON.stringify(previewRow(freshWorld().receipts[0]));
    for (const personal of ["Avery", "avery@example.com", "Sample Street", "90001", "Moon pin"]) expect(row).not.toContain(personal);
    expect(previewRow(freshWorld().receipts[0])).toMatchObject({ paymentMethod: "cc", hasShippingAddress: true, total: 2650 });
  });
  it("webhook signatures: exact, recent, and secret-bound", () => {
    const secret = "whsec_" + Buffer.from("etsy-secret").toString("base64");
    const body = '{"event_type":"order.paid"}';
    const t = String(Math.floor(Date.now() / 1000));
    const sig = "v1," + createHmac("sha256", Buffer.from("etsy-secret")).update(`msg_1.${t}.${body}`).digest("base64");
    expect(etsySignatureValid({ id: "msg_1", timestamp: t, signature: sig }, body, secret)).toBe(true);
    expect(etsySignatureValid({ id: "msg_1", timestamp: t, signature: `v1,bogus ${sig}` }, body, secret)).toBe(true); // any listed signature may match
    expect(etsySignatureValid({ id: "msg_1", timestamp: t, signature: sig }, body + " ", secret)).toBe(false);
    expect(etsySignatureValid({ id: "msg_2", timestamp: t, signature: sig }, body, secret)).toBe(false);
    expect(etsySignatureValid({ id: "msg_1", timestamp: String(Number(t) - 600), signature: sig }, body, secret)).toBe(false);
    expect(etsySignatureValid({ id: "msg_1", timestamp: t, signature: sig }, body, "")).toBe(false);
  });
});

// ------------------------------------------------------------------ connecting

describe("connecting Etsy", () => {
  it("owners only; asks only for read access to orders; uses the PKCE check", async () => {
    await expect(startEtsyConnect(db, cfg, B, "staff")).rejects.toBeInstanceOf(ConnectError);
    const { url } = await startEtsyConnect(db, cfg, B, "own");
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://www.etsy.com/oauth/connect");
    expect(u.searchParams.get("scope")).toBe("transactions_r");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe(cfg.redirectUri);
  });
  it("stores the pass locked, links the shop, and starts in look-first mode", async () => {
    expect(await connect()).toBe("https://app.example.com/connections?etsy=connected");
    expect(world.tokenForms[0]).toMatchObject({ grant_type: "authorization_code", client_id: "ks", code: "good-code" });
    const token = await get(etsyTokenPath(B));
    expect(token).toMatchObject({ shopId: "777", userId: "42" });
    expect(JSON.stringify(token)).not.toContain("access-1");
    expect(open(token!.accessToken, KEY)).toBe("42.access-1");
    expect(await get(`${root()}/connections/etsy`)).toMatchObject({ status: "connected", accountLabel: "JK Test Shop", scopes: ["transactions_r"] });
    expect((await get("etsyShops/777"))?.businessId).toBe(B);
    expect((await get(etsySettingsPath(B)))?.importEnabled).toBeUndefined();
  });
  it("a wrong verifier, a reused link and one shop for two businesses are all refused", async () => {
    const { url } = await startEtsyConnect(db, cfg, B, "own");
    const state = new URL(url).searchParams.get("state")!;
    world.challenge = "not-the-real-challenge";
    expect(await finishEtsyConnect(db, cfg, "https://a.example", { code: "good-code", state })).toContain("etsy=failed");
    expect(await finishEtsyConnect(db, cfg, "https://a.example", { code: "good-code", state })).toContain("etsy=expired");
    await connect();
    await newBusiness();
    expect(await connect()).toContain("etsy=in-use");
  });
});

// ------------------------------------------------------------------ syncing

describe("syncing Etsy", () => {
  it("look-first: records what orders look like and imports nothing", async () => {
    await connect();
    const out = await runEtsySync(db, B, cfg, "test", NOW);
    expect(out).toMatchObject({ status: "succeeded", counts: { previewed: 4, orders: 0 } });
    expect((await db.collection(`${root()}/orders`).get()).size).toBe(0);
    const run = (await db.collection(`${root()}/syncRuns`).get()).docs[0].data();
    expect(run).toMatchObject({ provider: "etsy", mode: "preview", paymentMethods: { cc: 2, other: 1, paypal: 1 } });
    expect(run.preview).toHaveLength(4);
    expect(JSON.stringify(run)).not.toMatch(/Avery|Blake|Casey|Sample Street|example\.com/);
    expect(await get(`${root()}/connections/etsy`)).toMatchObject({ mode: "preview" });
  });

  it("importing: each order once, in-person skipped, fees and refunds, sales reach Money", async () => {
    await connect();
    await startImporting();
    const out = await runEtsySync(db, B, cfg, "test", NOW);
    expect(out).toMatchObject({ status: "succeeded", counts: { seen: 4, orders: 4, inPerson: 1, customers: 3 } });
    // Etsy's copy of an in-person sale is imported and marked (merging is covered below).
    expect(await get(`${root()}/orders/etsy_1002`)).toMatchObject({ inPerson: true, total: 1500 });
    expect(await get(`${root()}/orders/etsy_1001`)).toMatchObject({ status: "paid", total: 2650, fees: 150, shipping: 250, customerName: "Avery Buyer", customerId: "etsy_buyer_501" });
    expect(await get(`${root()}/orders/etsy_1001/lines/etsy_9001`)).toMatchObject({ name: "Moon pin – Finish: Gold", quantity: 2, unitPrice: 1200, variantId: "v-moon" });
    expect(await get(`${root()}/orders/etsy_1003`)).toMatchObject({ status: "completed", total: 3000, fees: 220 });
    expect(await get(`${root()}/orders/etsy_1004`)).toMatchObject({ status: "cancelled" });
    expect(await get(`${root()}/customers/etsy_buyer_501`)).toMatchObject({ name: "Avery Buyer", source: "etsy" });

    expect(await settle(() => get(`${root()}/transactions/income-etsy_1001`), Boolean, "income 1001")).toMatchObject({ amount: 2650, date: "2026-12-10", channel: "etsy" });
    expect(await settle(() => get(`${root()}/transactions/fee-etsy_1001`), Boolean, "fee 1001")).toMatchObject({ amount: 150 });
    await settle(() => get(`${root()}/transactions/income-etsy_1003`), Boolean, "income 1003");
    expect(await get(`${root()}/transactions/income-etsy_1004`)).toBeUndefined();
    expect(await get(`${root()}/connections/etsy`)).toMatchObject({ mode: "import", status: "connected" });

    // Again: nothing new, nothing doubled.
    await runEtsySync(db, B, cfg, "test", NOW);
    expect((await db.collection(`${root()}/orders`).get()).size).toBe(4);
    expect((await db.collection(`${root()}/orders/etsy_1001/lines`).get()).size).toBe(1);
  });

  it("merges Etsy's copy of an in-person Square sale; suggests weaker look-alikes; remembers 'not the same'", async () => {
    // The Square sale Etsy copied (1002: $15.00 at 18:00), and an unrelated Square sale with 1001's amount, 4 hours later.
    const sq = (id: string, total: number, iso: string) => db.doc(`${root()}/orders/${id}`).set({
      channel: "square", status: "completed", currency: "USD", total, fees: 0, placedAt: Timestamp.fromDate(new Date(iso)), source: "square", externalId: id, ...audit });
    await sq("square_SQ9", 1500, "2026-12-11T17:59:52Z"); // Etsy's copy lands 8 seconds later, as in the live shop
    await sq("square_SQ10", 2650, "2026-12-10T22:00:00Z");
    await connect();
    await startImporting();
    const out = await runEtsySync(db, B, cfg, "test", NOW);
    expect(out.counts).toMatchObject({ autoMerged: 1, suggested: 1 });

    expect(await get(`${root()}/orders/etsy_1002`)).toMatchObject({ mergedInto: "square_SQ9", mergeKind: "auto" });
    expect(await get(`${root()}/orders/square_SQ9`)).toMatchObject({ mergedFrom: ["etsy_1002"] });
    // The copy is not a second sale; the fee Etsy charged on it still counts.
    await settle(() => get(`${root()}/transactions/income-square_SQ9`), Boolean, "income for the Square sale");
    expect(await settle(() => get(`${root()}/transactions/fee-etsy_1002`), Boolean, "Etsy's fee on the copy")).toMatchObject({ amount: 20 });
    // The copy is saved a moment before it is merged, so its income can appear briefly; it must then be gone.
    await settle(() => get(`${root()}/transactions/income-etsy_1002`), (v) => v === undefined, "no income for the merged copy");

    // Same amount, 4 hours apart, different items: only suggested, on the lower-ranked copy.
    expect(await get(`${root()}/orders/etsy_1001`)).toMatchObject({ possibleDuplicateOf: "square_SQ10" });
    expect((await get(`${root()}/orders/etsy_1001`))?.mergedInto).toBeUndefined();

    // "Not the same": never suggested again, even when Etsy changes the order.
    await db.doc(`${root()}/orders/etsy_1001`).update({ possibleDuplicateOf: FieldValue.delete(), notDuplicateOf: ["square_SQ10"] });
    world.receipts[0].updated_timestamp = ts("2026-12-14T10:00:00Z");
    const again = await runEtsySync(db, B, cfg, "test", NOW);
    expect(again.counts).toMatchObject({ autoMerged: 0, suggested: 0 });
    expect((await get(`${root()}/orders/etsy_1001`))?.possibleDuplicateOf).toBeUndefined();
  });

  it("keeps orders up to date, keeps hand changes, and re-reads an order handed back", async () => {
    await connect();
    await startImporting();
    await runEtsySync(db, B, cfg, "test", NOW);
    await db.doc(`${root()}/orders/etsy_1003`).update({ status: "refunded", statusSetByHand: true });
    const r1 = world.receipts[0];
    Object.assign(r1, { is_shipped: true, updated_timestamp: ts("2026-12-14T10:00:00Z") });
    world.receipts[2].updated_timestamp = ts("2026-12-14T11:00:00Z");
    await runEtsySync(db, B, cfg, "test", NOW);
    expect(await get(`${root()}/orders/etsy_1001`)).toMatchObject({ status: "shipped" });
    expect(await get(`${root()}/orders/etsy_1003`)).toMatchObject({ status: "refunded" }); // set by hand: kept

    world.receipts[2].updated_timestamp = ts("2026-11-01T00:00:00Z"); // now outside the window
    await db.doc(`${root()}/orders/etsy_1003`).update({ statusSetByHand: false, refetch: true });
    world.calls = [];
    await runEtsySync(db, B, cfg, "test", NOW);
    expect(world.calls).toContain("GET /v3/application/shops/777/receipts/1003");
    expect(await get(`${root()}/orders/etsy_1003`)).toMatchObject({ status: "completed" });
  });

  it("renews the hour-long pass, and asks to reconnect when Etsy refuses the renewal", async () => {
    await connect();
    await db.doc(etsyTokenPath(B)).update({ expiresAt: Timestamp.fromDate(new Date(NOW().getTime() + 60_000)) });
    await runEtsySync(db, B, cfg, "test", NOW);
    expect(world.tokenForms.at(-1)).toMatchObject({ grant_type: "refresh_token", client_id: "ks", refresh_token: "42.refresh-1" });
    expect(open((await get(etsyTokenPath(B)))!.accessToken, KEY)).toBe("42.access-2");

    world.refuseRefresh = true;
    await db.doc(etsyTokenPath(B)).update({ expiresAt: Timestamp.fromDate(new Date(NOW().getTime() + 60_000)) });
    expect((await runEtsySync(db, B, cfg, "test", NOW)).status).toBe("failed");
    expect(await get(`${root()}/connections/etsy`)).toMatchObject({ status: "expired", lastError: expect.stringMatching(/Connect Etsy again/) });
  });
});

// ------------------------------------------------------------------ webhook and disconnecting

describe("Etsy webhook and disconnecting", () => {
  const secret = "whsec_" + Buffer.from("etsy-secret").toString("base64");
  const sign = (body: string) => {
    const t = String(Math.floor(Date.now() / 1000));
    return { id: "msg_9", timestamp: t, signature: "v1," + createHmac("sha256", Buffer.from("etsy-secret")).update(`msg_9.${t}.${body}`).digest("base64") };
  };
  it("refuses unsigned deliveries and accepts signed ones for a connected shop", async () => {
    await connect();
    const body = JSON.stringify({ event_type: "order.paid", resource_url: "https://api.etsy.com/v3/application/shops/777/receipts/1001" });
    expect(await handleEtsyWebhook(db, secret, { id: "x", timestamp: "1", signature: "v1,AAAA" }, body)).toBe(401);
    expect(await handleEtsyWebhook(db, secret, sign(body), body)).toBe(200);
    expect(await handleEtsyWebhook(db, secret, sign("not json"), "not json")).toBe(400);
  });
  it("disconnecting forgets the pass and the shop link, keeps the data and the decision", async () => {
    await connect();
    await startImporting();
    await runEtsySync(db, B, cfg, "test", NOW);
    await expect(disconnectEtsy(db, B, "staff")).rejects.toBeInstanceOf(ConnectError);
    await disconnectEtsy(db, B, "own");
    expect(await get(etsyTokenPath(B))).toBeUndefined();
    expect(await get("etsyShops/777")).toBeUndefined();
    expect(await get(`${root()}/connections/etsy`)).toMatchObject({ status: "disconnected" });
    expect(await get(`${root()}/orders/etsy_1001`)).toBeDefined();
    expect(await get(etsySettingsPath(B))).toMatchObject({ importEnabled: true });
  });
});
