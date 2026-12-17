/**
 * The Square connector against a pretend Square (no network) and the real
 * Firestore emulator, where the ledger functions run on what it writes.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes, createHmac } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { open, seal, squareSignatureValid } from "../src/square/crypto";
import { isReturnOnly, mapCatalog, mapOrder, orderStatus, type SqCatalogObject, type SqCustomer, type SqOrder, type SqPayment } from "../src/square/map";
import { runSquareSync, tokenPath, type SquareConfig } from "../src/square/sync";
import { ConnectError, disconnect, finishConnect, handleWebhook, startConnect } from "../src/square/connect";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";

// ------------------------------------------------------------------ pretend Square

type World = {
  locations: object[];
  catalog: SqCatalogObject[];
  counts: object[];
  orders: SqOrder[];
  customers: SqCustomer[];
  payments: SqPayment[];
  unauthorized: boolean;
  calls: string[];
  tokenRequests: Record<string, string>[];
  revoked: string[];
};

const money = (amount: number) => ({ amount, currency: "USD" });

function freshWorld(): World {
  return {
    locations: [{ id: "L1", name: "Studio", status: "ACTIVE" }, { id: "L2", name: "Closed shop", status: "INACTIVE" }],
    catalog: [
      { id: "C1", type: "CATEGORY", category_data: { name: "Pins" } },
      { id: "I1", type: "ITEM", item_data: { name: "Moon pin", categories: [{ id: "C1" }], variations: [
        { id: "V1", type: "ITEM_VARIATION", item_variation_data: { item_id: "I1", name: "Regular", sku: "MOON-1", price_money: money(1200) } },
      ] } },
      { id: "I2", type: "ITEM", item_data: { name: "Pin board", variations: [
        { id: "V2", type: "ITEM_VARIATION", item_variation_data: { item_id: "I2", name: "Small", price_money: money(3000) } },
        { id: "V3", type: "ITEM_VARIATION", item_variation_data: { item_id: "I2", name: "Large", sku: "BOARD-L", price_money: money(4500) } },
      ] } },
    ],
    counts: [
      { catalog_object_id: "V1", catalog_object_type: "ITEM_VARIATION", state: "IN_STOCK", location_id: "L1", quantity: "7" },
      { catalog_object_id: "V2", catalog_object_type: "ITEM_VARIATION", state: "IN_STOCK", location_id: "L1", quantity: "2.5" },
      { catalog_object_id: "V3", catalog_object_type: "ITEM_VARIATION", state: "IN_STOCK", location_id: "L1", quantity: "0" },
    ],
    orders: [
      { id: "O1", location_id: "L1", state: "COMPLETED", created_at: "2026-11-20T18:00:00Z", updated_at: "2026-11-20T18:05:00Z", customer_id: "K1",
        line_items: [{ uid: "li1", name: "Moon pin", variation_name: "Regular", quantity: "2", catalog_object_id: "V1", base_price_money: money(1200) }],
        tenders: [{ id: "T1", type: "CARD", amount_money: money(2400) }], total_money: money(2400) },
      { id: "O2", location_id: "L1", state: "OPEN", created_at: "2026-12-11T18:00:00Z", updated_at: "2026-12-11T18:00:00Z",
        line_items: [{ uid: "li2", name: "Pin board", variation_name: "Small", quantity: "1", catalog_object_id: "V2", base_price_money: money(3000) }],
        tenders: [{ id: "T2", type: "CARD", amount_money: money(3000) }], total_money: money(3000) },
      { id: "O3", location_id: "L1", state: "DRAFT", created_at: "2026-12-12T18:00:00Z", updated_at: "2026-12-12T18:00:00Z", total_money: money(500),
        line_items: [{ uid: "li3", name: "Draft", quantity: "1", base_price_money: money(500) }] },
      { id: "O4", location_id: "L1", state: "CANCELED", created_at: "2026-12-12T19:00:00Z", updated_at: "2026-12-12T19:00:00Z", total_money: money(1200),
        tenders: [{ id: "T4", type: "CARD", amount_money: money(1200) }],
        line_items: [{ uid: "li4", name: "Moon pin", quantity: "1", catalog_object_id: "V1", base_price_money: money(1200) }] },
      { id: "O5", location_id: "L1", state: "COMPLETED", created_at: "2026-12-12T20:00:00Z", updated_at: "2026-12-12T20:00:00Z",
        line_items: [{ uid: "li5", name: "Moon pin", quantity: "1", catalog_object_id: "V1", base_price_money: money(1200) }],
        tenders: [{ id: "T5", type: "CARD", amount_money: money(1200) }], total_money: money(1200) },
    ],
    customers: [
      { id: "K1", given_name: "Casey", family_name: "Sample", email_address: "casey@example.com" },
      { id: "K2", given_name: "Robin", family_name: "Payer" },
      { id: "K3" }, // a blank "instant profile" Square makes from a card tap
    ],
    // As in Square: fees and refunded amounts live on payments; a tender's id is its payment's id.
    payments: [
      { id: "T1", order_id: "O1", status: "COMPLETED", amount_money: money(2400), processing_fee: [{ amount_money: money(99) }] },
      { id: "T2", order_id: "O2", status: "APPROVED", amount_money: money(3000), customer_id: "K2" },
      { id: "T5", order_id: "O5", status: "COMPLETED", amount_money: money(1200), customer_id: "K3" },
      { id: "T4", order_id: "O4", status: "CANCELED", amount_money: money(1200), customer_id: "K1-OLD" },
    ],
    unauthorized: false,
    calls: [],
    tokenRequests: [],
    revoked: [],
  };
}

let world = freshWorld();

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const key = `${init?.method ?? "GET"} ${url.pathname}`;
  world.calls.push(key);
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

  if (url.pathname === "/oauth2/token") {
    world.tokenRequests.push(body);
    if (body.grant_type === "authorization_code" && body.code !== "good-code") return json(400, { message: "bad code" });
    return json(200, { access_token: `access-${world.tokenRequests.length}`, refresh_token: `refresh-${world.tokenRequests.length}`, expires_at: "2027-03-01T00:00:00Z", merchant_id: "M1" });
  }
  if (url.pathname === "/oauth2/revoke") { world.revoked.push(body.access_token); return json(200, { success: true }); }
  if (world.unauthorized) return json(401, { errors: [{ category: "AUTHENTICATION_ERROR", code: "UNAUTHORIZED", detail: "expired" }] });

  switch (key) {
    case "GET /v2/merchants/M1": return json(200, { merchant: { id: "M1", business_name: "Sample Pin Studio" } });
    case "GET /v2/locations": return json(200, { locations: world.locations });
    case "GET /v2/catalog/list": {
      // Two pages, to prove paging works.
      const all = world.catalog;
      return url.searchParams.get("cursor") ? json(200, { objects: all.slice(2) }) : json(200, { objects: all.slice(0, 2), cursor: "page2" });
    }
    case "POST /v2/inventory/counts/batch-retrieve": return json(200, { counts: world.counts });
    case "POST /v2/orders/search": {
      const since = body.query?.filter?.date_time_filter?.updated_at?.start_at as string;
      return json(200, { orders: world.orders.filter((o) => (o.updated_at ?? "") >= since) });
    }
    case "POST /v2/orders/batch-retrieve":
      return json(200, { orders: world.orders.filter((o) => (body.order_ids as string[]).includes(o.id)) });
    case "POST /v2/customers/bulk-retrieve":
      // Square answers an id it has merged with the merged profile, under the id that was asked for.
      return json(200, { responses: Object.fromEntries((body.customer_ids as string[]).map((id) => [id, { customer: world.customers.find((c) => c.id === (id === "K1-OLD" ? "K1" : id)) }])) });
  }
  if (key.startsWith("GET /v2/payments/")) {
    const p = world.payments.find((x) => x.id === decodeURIComponent(url.pathname.split("/").pop()!));
    return p ? json(200, { payment: p }) : json(404, { errors: [{ code: "NOT_FOUND", detail: "no payment" }] });
  }
  return json(404, { errors: [{ code: "NOT_FOUND", detail: key }] });
}) as typeof fetch;

// ------------------------------------------------------------------ setup

let db: Firestore;
const KEY = randomBytes(32).toString("base64");
const cfg: SquareConfig = { env: "sandbox", appId: "sandbox-app", appSecret: "app-secret", tokenKey: KEY, fetch: fakeFetch };
const NOW = () => new Date("2026-12-15T12:00:00Z");
const audit = { createdAt: Timestamp.now(), updatedAt: Timestamp.now(), createdBy: "t", updatedBy: "t" };
let B = "";
const root = () => `businesses/${B}`;

async function settle<T>(read: () => Promise<T>, done: (v: T) => boolean, label: string): Promise<T> {
  const deadline = Date.now() + 30_000;
  let last: T | undefined;
  while (Date.now() < deadline) {
    last = await read();
    if (done(last)) return last;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for: ${label}. Last value: ${JSON.stringify(last)}`);
}
const get = async (path: string) => (await db.doc(path).get()).data();

async function newBusiness() {
  B = `sq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await db.doc(root()).set({ name: "Square test", currency: "USD", timezone: "America/Los_Angeles", ownerUid: "own", ...audit });
  await db.doc(`${root()}/members/own`).set({ role: "owner", ...audit });
  await db.doc(`${root()}/members/staff`).set({ role: "staff", ...audit });
}

/** Connects through the real OAuth steps; returns the redirect target. */
async function connect(): Promise<string> {
  const { url } = await startConnect(db, cfg, B, "own");
  const state = new URL(url).searchParams.get("state")!;
  return finishConnect(db, cfg, "https://app.example.com", { code: "good-code", state });
}

beforeAll(() => {
  initializeApp({ projectId: "demo-sbm" });
  db = getFirestore();
});
beforeEach(async () => {
  world = freshWorld();
  await newBusiness();
  // Each test uses its own Square account id, so the merchant link never collides.
  await db.doc("squareMerchants/M1").delete();
});

// ------------------------------------------------------------------ pure pieces

describe("square mapping", () => {
  it("turns items and variations into products and variants, with SKU stand-ins", () => {
    const { products, variants } = mapCatalog(freshWorld().catalog, "USD");
    expect(products.map((p) => [p.id, p.data.name, p.data.category])).toEqual([["square_I1", "Moon pin", "Pins"], ["square_I2", "Pin board", undefined]]);
    expect(variants.find((v) => v.id === "square_V2")?.data).toMatchObject({ productId: "square_I2", sku: "SQ-V2", price: 3000, currency: "USD", externalIds: { square: "V2" } });
  });
  it("only paid, shipped and completed orders can reach the books", () => {
    expect(orderStatus({ id: "x", state: "DRAFT" }, 100)).toBeNull();
    expect(orderStatus({ id: "x", state: "CANCELED" }, 100)).toBe("cancelled");
    expect(orderStatus({ id: "x", state: "OPEN" }, 100)).toBe("open");
    expect(orderStatus({ id: "x", state: "OPEN", tenders: [{ amount_money: money(100) }] }, 100)).toBe("paid");
    expect(orderStatus({ id: "x", state: "COMPLETED" }, 100)).toBe("completed");
    expect(orderStatus({ id: "x", state: "COMPLETED", returns: [{}] }, 0)).toBe("refunded");
  });
  it("takes fees and refunds from the payments, as Square keeps them", () => {
    const sale: SqOrder = { id: "P", state: "COMPLETED", created_at: "2026-12-01T00:00:00Z", total_money: money(5000),
      tenders: [{ id: "PAY", amount_money: money(5000) }], line_items: [{ uid: "a", name: "Pin", quantity: "1.6", base_price_money: money(5000) }] };
    const partly = mapOrder(sale, new Map(), "USD", [{ id: "PAY", status: "COMPLETED", refunded_money: money(2000), processing_fee: [{ amount_money: money(150) }] }])!;
    expect(partly.data).toMatchObject({ status: "completed", total: 3000, fees: 150, channel: "square", source: "square", externalId: "P" });
    const shipped = mapOrder({ ...sale, total_service_charge_money: money(700) }, new Map(), "USD")!;
    expect(shipped.data).toMatchObject({ shipping: 700 });
    expect(partly.lines[0].data).toMatchObject({ quantity: 2, unitPrice: 5000 });
    const fully = mapOrder(sale, new Map(), "USD", [{ id: "PAY", status: "COMPLETED", refunded_money: money(5000) }])!;
    expect(fully.data).toMatchObject({ status: "refunded", total: 0 });
    expect(mapOrder(sale, new Map(), "USD", [{ id: "PAY", status: "FAILED", processing_fee: [{ amount_money: money(150) }] }])!.data).toMatchObject({ fees: 0 });
  });
  it("a refund record is not a sale of its own", () => {
    const ret: SqOrder = { id: "R", state: "COMPLETED", returns: [{ source_order_id: "P" }], net_amounts: { total_money: money(-5000) } };
    expect(isReturnOnly(ret)).toBe(true);
    expect(mapOrder(ret, new Map(), "USD")).toBeNull();
  });
});

describe("square security pieces", () => {
  it("a locked pass opens only with the same key", () => {
    const sealed = seal("secret-pass", KEY);
    expect(sealed).not.toContain("secret-pass");
    expect(open(sealed, KEY)).toBe("secret-pass");
    expect(() => open(sealed, randomBytes(32).toString("base64"))).toThrow();
  });
  it("webhook signatures are checked exactly", () => {
    const url = "https://app.example.com/api/square/webhook";
    const body = '{"type":"order.updated"}';
    const sig = createHmac("sha256", "sig-key").update(url + body).digest("base64");
    expect(squareSignatureValid(sig, url, body, "sig-key")).toBe(true);
    expect(squareSignatureValid(sig, url, body + " ", "sig-key")).toBe(false);
    expect(squareSignatureValid(sig, url + "x", body, "sig-key")).toBe(false);
    expect(squareSignatureValid(undefined, url, body, "sig-key")).toBe(false);
    expect(squareSignatureValid(sig, url, body, "")).toBe(false);
  });
});

// ------------------------------------------------------------------ connecting

describe("connecting Square", () => {
  it("only an owner can start, and the pass is stored locked", async () => {
    await expect(startConnect(db, cfg, B, "staff")).rejects.toBeInstanceOf(ConnectError);
    await expect(startConnect(db, cfg, B, undefined)).rejects.toBeInstanceOf(ConnectError);
    const { url } = await startConnect(db, cfg, B, "own");
    expect(url).toMatch(/^https:\/\/connect\.squareupsandbox\.com\/oauth2\/authorize\?/);
    expect(new URL(url).searchParams.get("scope")).not.toMatch(/WRITE/);

    const state = new URL(url).searchParams.get("state")!;
    expect(await finishConnect(db, cfg, "https://app.example.com", { code: "good-code", state })).toBe("https://app.example.com/connections?square=connected");
    const token = await get(tokenPath(B));
    expect(token?.merchantId).toBe("M1");
    expect(JSON.stringify(token)).not.toContain("access-1");
    expect(open(token!.accessToken, KEY)).toBe("access-1");
    expect(await get(`${root()}/connections/square`)).toMatchObject({ status: "connected", accountLabel: "Sample Pin Studio" });
    expect((await get("squareMerchants/M1"))?.businessId).toBe(B);
  });

  it("a connect link works once, and refusals come back as plain results", async () => {
    const { url } = await startConnect(db, cfg, B, "own");
    const state = new URL(url).searchParams.get("state")!;
    expect(await finishConnect(db, cfg, "https://a.example", { error: "access_denied", state })).toContain("square=declined");
    expect(await finishConnect(db, cfg, "https://a.example", { code: "good-code", state })).toContain("square=expired");
    expect(await finishConnect(db, cfg, "https://a.example", { code: "good-code", state: "made-up-state-value-123456" })).toContain("square=expired");
    expect(await finishConnect(db, cfg, "https://a.example", { code: "good-code" })).toContain("square=invalid");
  });

  it("one Square account cannot feed two businesses", async () => {
    await connect();
    const first = B;
    await newBusiness();
    expect(await connect()).toContain("square=in-use");
    expect(world.revoked).toContain("access-2");
    expect((await get("squareMerchants/M1"))?.businessId).toBe(first);
  });
});

// ------------------------------------------------------------------ syncing

describe("syncing Square", () => {
  it("files items, stock, customers and orders, and sales reach Money", async () => {
    await connect();
    const out = await runSquareSync(db, B, cfg, "test", NOW);
    expect(out).toMatchObject({ ran: true, status: "succeeded", counts: { locations: 1, products: 2, variants: 3, stock: 3, orders: 4, customers: 2 } });

    expect(await get(`${root()}/products/square_I1`)).toMatchObject({ name: "Moon pin", status: "active", source: "square", createdBy: "system:square" });
    expect(await get(`${root()}/stockLevels/square_V2_square_L1`)).toMatchObject({ quantity: 2, productId: "square_I2" });
    expect(await get(`${root()}/locations/square_L2`)).toBeUndefined();
    expect(await get(`${root()}/orders/square_O1`)).toMatchObject({ status: "completed", total: 2400, fees: 99, customerId: "square_K1", customerName: "Casey Sample" });
    // Square put this buyer on the payment, not the order; a blank card profile is not brought in.
    expect(await get(`${root()}/orders/square_O2`)).toMatchObject({ status: "paid", total: 3000, customerId: "square_K2", customerName: "Robin Payer" });
    const o5 = await get(`${root()}/orders/square_O5`);
    expect(o5?.customerId).toBeUndefined();
    expect(await get(`${root()}/customers/square_K3`)).toBeUndefined();
    expect(await get(`${root()}/customers/square_K2`)).toMatchObject({ name: "Robin Payer", source: "square" });
    expect(await get(`${root()}/orders/square_O3`)).toBeUndefined();
    // Paid with an old, since-merged profile id: linked to the merged client, counted once.
    expect(await get(`${root()}/orders/square_O4`)).toMatchObject({ status: "cancelled", customerId: "square_K1" });
    expect(await get(`${root()}/customers/square_K1-OLD`)).toBeUndefined();
    expect(await get(`${root()}/orders/square_O1/lines/square_li1`)).toMatchObject({ name: "Moon pin", quantity: 2, unitPrice: 1200, variantId: "square_V1" });

    // The ledger functions, running in the emulator, book the sale and the fee on the Los Angeles day.
    const income = await settle(() => get(`${root()}/transactions/income-square_O1`), Boolean, "income for O1");
    expect(income).toMatchObject({ type: "income", amount: 2400, date: "2026-11-20", channel: "square" });
    expect(await settle(() => get(`${root()}/transactions/fee-square_O1`), Boolean, "fee for O1")).toMatchObject({ type: "fee", amount: 99 });
    await settle(() => get(`${root()}/transactions/income-square_O2`), Boolean, "income for O2");
    expect(await get(`${root()}/transactions/income-square_O4`)).toBeUndefined();

    const run = (await db.collection(`${root()}/syncRuns`).get()).docs.map((d) => d.data());
    expect(run).toHaveLength(1);
    expect(run[0]).toMatchObject({ provider: "square", status: "succeeded" });
    expect(await get(`${root()}/connections/square`)).toMatchObject({ status: "connected" });
  });

  it("a second run changes nothing and keeps what people added", async () => {
    await connect();
    await runSquareSync(db, B, cfg, "test", NOW);
    await db.doc(`${root()}/stockLevels/square_V1_square_L1`).update({ reorderPoint: 3 });
    await runSquareSync(db, B, cfg, "test", NOW);
    expect((await db.collection(`${root()}/products`).get()).size).toBe(2);
    expect((await db.collection(`${root()}/orders/square_O1/lines`).get()).size).toBe(1);
    expect(await get(`${root()}/stockLevels/square_V1_square_L1`)).toMatchObject({ quantity: 7, reorderPoint: 3 });
  });

  it("follows changes in Square: refunds, removed items, changed lines", async () => {
    await connect();
    await runSquareSync(db, B, cfg, "test", NOW);
    await settle(() => get(`${root()}/transactions/income-square_O1`), Boolean, "income for O1");

    world.catalog = world.catalog.filter((o) => o.id !== "I2");
    // As Square does it: the old sale is untouched; a new return order points at it, and its payment shows the refund.
    world.orders.push({ id: "R1", location_id: "L1", state: "COMPLETED", created_at: "2026-12-14T10:00:00Z", updated_at: "2026-12-14T10:00:00Z",
      returns: [{ source_order_id: "O1" }], net_amounts: { total_money: money(-2400) } });
    world.payments[0].refunded_money = money(2400);
    const o2 = world.orders.find((o) => o.id === "O2")!;
    Object.assign(o2, { updated_at: "2026-12-14T11:00:00Z", line_items: [{ uid: "li2b", name: "Pin board", variation_name: "Large", quantity: "1", catalog_object_id: "V3", base_price_money: money(3000) }] });
    await runSquareSync(db, B, cfg, "test", NOW);

    expect(await get(`${root()}/products/square_I2`)).toMatchObject({ status: "archived" });
    expect(world.calls).toContain("POST /v2/orders/batch-retrieve"); // O1 was outside the window: fetched because of R1
    expect(await get(`${root()}/orders/square_O1`)).toMatchObject({ status: "refunded", total: 0 });
    expect(await get(`${root()}/orders/square_R1`)).toBeUndefined();
    await settle(() => get(`${root()}/transactions/income-square_O1`), (v) => v === undefined, "refunded sale leaves Money");
    expect((await db.collection(`${root()}/orders/square_O2/lines`).get()).docs.map((d) => d.id)).toEqual(["square_li2b"]);
  });

  it("a status or client set by hand survives syncs until handed back to Square", async () => {
    await connect();
    await runSquareSync(db, B, cfg, "test", NOW);
    await db.doc(`${root()}/customers/c-manual`).set({ name: "Hand Picked", ...audit });
    await db.doc(`${root()}/orders/square_O2`).update({ status: "cancelled", statusSetByHand: true, customerId: "c-manual", customerName: "Hand Picked", clientSetByHand: true });
    world.orders.find((o) => o.id === "O2")!.updated_at = "2026-12-14T12:00:00Z"; // Square changed it meanwhile
    await runSquareSync(db, B, cfg, "test", NOW);
    expect(await get(`${root()}/orders/square_O2`)).toMatchObject({ status: "cancelled", customerId: "c-manual", customerName: "Hand Picked", total: 3000 });

    // "Follow Square again": the flags go, and the order is read again even though Square has not changed it since.
    world.calls = [];
    // Make O2 older than the sync window, so only the hand-back can bring it in again.
    world.orders.find((o) => o.id === "O2")!.updated_at = "2026-11-01T00:00:00Z";
    await db.doc(`${root()}/orders/square_O2`).update({ statusSetByHand: false, clientSetByHand: false, refetch: true });
    await runSquareSync(db, B, cfg, "test", () => new Date("2026-12-30T12:00:00Z"));
    expect(world.calls).toContain("POST /v2/orders/batch-retrieve");
    const o2 = await get(`${root()}/orders/square_O2`);
    expect(o2).toMatchObject({ status: "paid", customerId: "square_K2", customerName: "Robin Payer" });
    expect(o2?.refetch).toBeUndefined();
  });

  it("an expired pass is reported in plain words", async () => {
    await connect();
    world.unauthorized = true;
    const out = await runSquareSync(db, B, cfg, "test", NOW);
    expect(out.status).toBe("failed");
    expect(await get(`${root()}/connections/square`)).toMatchObject({ status: "expired", lastError: expect.stringMatching(/Connect Square again/) });
  });

  it("refreshes a pass that is about to expire", async () => {
    await connect();
    await db.doc(tokenPath(B)).update({ expiresAt: Timestamp.fromDate(new Date("2026-12-17T00:00:00Z")) });
    await runSquareSync(db, B, cfg, "test", NOW);
    expect(world.tokenRequests.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(open((await get(tokenPath(B)))!.accessToken, KEY)).toBe("access-2");
  });

  it("does not run twice at once; the running sync goes round again instead", async () => {
    await connect();
    await db.doc(tokenPath(B)).update({ syncLeaseUntil: Timestamp.fromDate(new Date(NOW().getTime() + 60_000)) });
    expect(await runSquareSync(db, B, cfg, "test", NOW)).toEqual({ ran: false });
    expect((await get(tokenPath(B)))?.rerun).toBe(true);
  });

  it("does nothing for a business that is not connected", async () => {
    expect(await runSquareSync(db, B, cfg, "test", NOW)).toEqual({ ran: false });
  });
});

// ------------------------------------------------------------------ webhooks and disconnecting

describe("webhooks and disconnecting", () => {
  const url = "https://app.example.com/api/square/webhook";
  const signed = (body: string) => createHmac("sha256", "sig-key").update(url + body).digest("base64");

  it("refuses unsigned or wrongly signed notifications", async () => {
    const body = JSON.stringify({ type: "order.updated", merchant_id: "M1" });
    expect(await handleWebhook(db, cfg, "sig-key", url, undefined, body)).toBe(401);
    expect(await handleWebhook(db, cfg, "sig-key", url, signed(body + "x"), body)).toBe(401);
    expect(await handleWebhook(db, cfg, "sig-key", url, signed(body), body)).toBe(200);
  });

  it("Square withdrawing access disconnects the business", async () => {
    await connect();
    const body = JSON.stringify({ type: "oauth.authorization.revoked", merchant_id: "M1" });
    expect(await handleWebhook(db, cfg, "sig-key", url, signed(body), body)).toBe(200);
    expect(await get(tokenPath(B))).toBeUndefined();
    expect(await get(`${root()}/connections/square`)).toMatchObject({ status: "disconnected" });
  });

  it("disconnecting cancels the pass with Square and keeps imported data", async () => {
    await connect();
    await runSquareSync(db, B, cfg, "test", NOW);
    await expect(disconnect(db, cfg, B, "staff")).rejects.toBeInstanceOf(ConnectError);
    await disconnect(db, cfg, B, "own");
    expect(world.revoked).toEqual(["access-1"]);
    expect(await get(tokenPath(B))).toBeUndefined();
    expect(await get("squareMerchants/M1")).toBeUndefined();
    expect(await get(`${root()}/connections/square`)).toMatchObject({ status: "disconnected" });
    expect(await get(`${root()}/orders/square_O1`)).toBeDefined();
  });
});
