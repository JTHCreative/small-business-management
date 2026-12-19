/**
 * The item summary on orders: filling it in on orders saved before it existed,
 * and the query the Orders list uses to show only orders containing an item.
 * Runs in the Firestore emulator.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { summarizeItems } from "@sbm/schema";
import { backfillOrderItems } from "../src/connectors/common";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
let db: Firestore;
const B = `items-${Date.now()}`;
// The filter tests get their own business so the backfill tests' orders cannot match their items.
const F = `${B}-filter`;
let root = `businesses/${B}`;
const at = (iso: string) => Timestamp.fromDate(new Date(iso));
const audit = { createdAt: at("2026-12-01T00:00:00Z"), updatedAt: at("2026-12-01T00:00:00Z"), createdBy: "t", updatedBy: "t" };
const order = (placedAt: string, extra: object = {}) => ({ channel: "market", status: "paid", currency: "USD", total: 1000, fees: 0, placedAt: at(placedAt), ...audit, ...extra });
const line = (name: string, quantity: number, variantId?: string) => ({ name, quantity, unitPrice: 500, ...(variantId ? { variantId } : {}), ...audit });

async function addOrder(id: string, placedAt: string, lines: ReturnType<typeof line>[], extra: object = {}) {
  await db.doc(`${root}/orders/${id}`).set(order(placedAt, extra));
  for (const [i, l] of lines.entries()) await db.doc(`${root}/orders/${id}/lines/${i + 1}`).set(l);
}
const ids = async (q: FirebaseFirestore.Query) => (await q.get()).docs.map((d) => d.id);

beforeAll(async () => {
  initializeApp({ projectId: "demo-sbm" });
  db = getFirestore();
  for (const b of [B, F]) await db.doc(`businesses/${b}`).set({ name: "Items test", currency: "USD", timezone: "America/Los_Angeles", ownerUid: "t", ...audit });
});

describe("backfillOrderItems", () => {
  const flag = () => db.doc(`${root}/tokens/square`);

  it("fills in orders saved before the summary existed, from their lines", async () => {
    await addOrder("old1", "2026-12-01T10:00:00Z", [line("Moon pin", 2, "v_moon"), line("Moon pin", 1, "v_moon"), line("Sticker", 4)]);
    await addOrder("old2", "2026-12-02T10:00:00Z", []);
    // Already summarised: left exactly as it is, even though its lines say something else.
    await addOrder("done", "2026-12-03T10:00:00Z", [line("Star pin", 9, "v_star")], { itemCount: 1, items: [{ name: "Kept", quantity: 1 }], itemKeys: ["name:kept"] });

    expect(await backfillOrderItems(db, B, flag())).toBe(2);

    expect((await db.doc(`${root}/orders/old1`).get()).data()).toMatchObject({
      itemCount: 7,
      items: [{ name: "Moon pin", quantity: 3, variantId: "v_moon" }, { name: "Sticker", quantity: 4 }],
      itemKeys: ["v_moon", "name:sticker"],
    });
    expect((await db.doc(`${root}/orders/old2`).get()).data()).toMatchObject({ itemCount: 0, items: [], itemKeys: [] });
    expect((await db.doc(`${root}/orders/done`).get()).data()).toMatchObject({ itemCount: 1, items: [{ name: "Kept", quantity: 1 }], itemKeys: ["name:kept"] });
    expect((await flag().get()).get("itemsBackfilled")).toBe(true);
  });

  it("does not leave the order's other fields or lines changed", async () => {
    const o = (await db.doc(`${root}/orders/old1`).get()).data()!;
    expect(o).toMatchObject({ channel: "market", status: "paid", total: 1000, createdBy: "t" });
    expect((await db.collection(`${root}/orders/old1/lines`).get()).size).toBe(3);
  });

  it("runs once: later orders without a summary are left to the sync that writes them", async () => {
    await addOrder("late", "2026-12-04T10:00:00Z", [line("Late pin", 1)]);
    expect(await backfillOrderItems(db, B, flag())).toBe(0);
    expect((await db.doc(`${root}/orders/late`).get()).get("itemCount")).toBeUndefined();
  });
});

describe("filtering orders by item", () => {
  const orders = () => db.collection(`businesses/${F}/orders`);

  beforeAll(async () => {
    root = `businesses/${F}`;
    const s = (lines: { name: string; quantity: number; variantId?: string }[]) => summarizeItems(lines);
    const moon = { name: "Moon pin", quantity: 1, variantId: "v_moon" };
    await addOrder("q1", "2026-12-10T10:00:00Z", [], { ...s([moon, { name: "Sticker", quantity: 2 }]), channel: "square", status: "paid" });
    await addOrder("q2", "2026-12-11T10:00:00Z", [], { ...s([moon]), channel: "etsy", status: "shipped" });
    await addOrder("q3", "2026-12-12T10:00:00Z", [], { ...s([{ name: "Star pin", quantity: 3, variantId: "v_star" }]), channel: "square", status: "paid" });
    await addOrder("q4", "2026-12-13T10:00:00Z", [], { ...s([{ name: "Sticker", quantity: 1 }]), channel: "etsy", status: "paid" });
    await addOrder("q5", "2026-12-14T10:00:00Z", [], { channel: "market" }); // no summary at all: never matches an item
  });

  it("finds orders containing a linked item, newest first", async () => {
    expect(await ids(orders().where("itemKeys", "array-contains", "v_moon").orderBy("placedAt", "desc"))).toEqual(["q2", "q1"]);
  });

  it("finds items that are not linked to inventory by name", async () => {
    expect(await ids(orders().where("itemKeys", "array-contains", "name:sticker").orderBy("placedAt", "desc"))).toEqual(["q4", "q1"]);
  });

  it("combines with the status and channel filters the page already has", async () => {
    const moon = orders().where("itemKeys", "array-contains", "v_moon");
    expect(await ids(moon.where("status", "==", "shipped").orderBy("placedAt", "desc"))).toEqual(["q2"]);
    expect(await ids(moon.where("channel", "==", "square").orderBy("placedAt", "desc"))).toEqual(["q1"]);
    expect(await ids(moon.where("status", "==", "paid").where("channel", "==", "etsy").orderBy("placedAt", "desc"))).toEqual([]);
  });

  it("matches nothing for an item no order has", async () => {
    expect(await ids(orders().where("itemKeys", "array-contains", "v_nope").orderBy("placedAt", "desc"))).toEqual([]);
  });
});

/**
 * The emulator answers any query, so it cannot tell us an index is missing;
 * production can. These are the item-filter queries the Orders page can build.
 */
describe("item filter indexes", () => {
  type Field = { fieldPath: string; order?: string; arrayConfig?: string };
  const { indexes } = JSON.parse(readFileSync(fileURLToPath(new URL("../../firebase/firestore.indexes.json", import.meta.url)), "utf8")) as { indexes: { collectionGroup: string; fields: Field[] }[] };
  const has = (...extra: string[]) => indexes.some((ix) => {
    if (ix.collectionGroup !== "orders") return false;
    const want = ["itemKeys:CONTAINS", ...extra.map((f) => `${f}:ASCENDING`), "placedAt:DESCENDING"];
    return ix.fields.map((f) => `${f.fieldPath}:${f.arrayConfig ?? f.order}`).join(",") === want.join(",");
  });

  it.each([
    ["item alone", []],
    ["item and status", ["status"]],
    ["item and channel", ["channel"]],
    ["item, status and channel", ["status", "channel"]],
  ])("has an index for %s", (_label, extra) => {
    expect(has(...extra)).toBe(true);
  });

  /** The same, for an event: equality on eventId, then any of status and channel, newest first. */
  const hasEvent = (...extra: string[]) => indexes.some((ix) =>
    ix.collectionGroup === "orders"
    && ix.fields.map((f) => `${f.fieldPath}:${f.arrayConfig ?? f.order}`).join(",") === ["eventId:ASCENDING", ...extra.map((f) => `${f}:ASCENDING`), "placedAt:DESCENDING"].join(","));
  it.each([
    ["event alone", []],
    ["event and status", ["status"]],
    ["event and channel", ["channel"]],
    ["event, status and channel", ["status", "channel"]],
  ])("has an index for %s", (_label, extra) => {
    expect(hasEvent(...extra)).toBe(true);
  });
});
