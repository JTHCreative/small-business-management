/**
 * Runs the real functions in the emulator: writes orders and entries the way
 * the app and the connectors will, then waits for the books to settle.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
let db: Firestore;
const B = `biz-${Date.now()}`;
const root = `businesses/${B}`;
const at = (iso: string) => Timestamp.fromDate(new Date(iso));
const audit = { createdAt: at("2026-12-01T00:00:00Z"), updatedAt: at("2026-12-01T00:00:00Z"), createdBy: "t", updatedBy: "t" };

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
const stat = async (id: string) => (await db.doc(`${root}/stats/${id}`).get()).data();
const entry = async (id: string) => (await db.doc(`${root}/transactions/${id}`).get()).data();
const order = (extra: object) => ({ channel: "market", status: "paid", currency: "USD", total: 2400, fees: 0, placedAt: at("2026-12-05T20:00:00Z"), ...audit, ...extra });

beforeAll(async () => {
  initializeApp({ projectId: "demo-sbm" });
  db = getFirestore();
  // Los Angeles is UTC-8 in December: 2026-12-06T03:00Z is still 5 December there.
  await db.doc(root).set({ name: "Ledger test", currency: "USD", timezone: "America/Los_Angeles", ownerUid: "t", ...audit });
});

describe("ledger functions", () => {
  it("a paid order gets an income entry dated in the business's time zone, and totals follow", async () => {
    await db.doc(`${root}/orders/o1`).set(order({ placedAt: at("2026-12-06T03:00:00Z") }));
    const income = await settle(() => entry("income-o1"), Boolean, "income entry for o1");
    expect(income).toMatchObject({ type: "income", amount: 2400, date: "2026-12-05", orderId: "o1", channel: "market", auto: true, categoryId: "sales" });
    expect(await entry("fee-o1")).toBeUndefined();
    const day = await settle(() => stat("daily_2026-12-05"), (s) => s?.revenue === 2400, "daily total");
    expect(day).toMatchObject({ period: "daily", key: "2026-12-05", revenue: 2400, orderCount: 1, fees: 0, currency: "USD" });
    expect((await stat("month_2026-12"))?.byChannel).toEqual({ market: { revenue: 2400, orderCount: 1 } });
  });

  it("platform fees become a fee entry", async () => {
    await db.doc(`${root}/orders/square_s1`).set(order({ channel: "square", total: 5000, fees: 175, source: "square", externalId: "s1" }));
    expect(await settle(() => entry("fee-square_s1"), Boolean, "fee entry")).toMatchObject({ type: "fee", amount: 175, channel: "square", auto: true });
    const m = await settle(() => stat("month_2026-12"), (s) => s?.revenue === 7400 && s?.fees === 175, "month with fee");
    expect(m).toMatchObject({ orderCount: 2, byChannel: { market: { revenue: 2400, orderCount: 1 }, square: { revenue: 5000, orderCount: 1 } } });
  });

  it("an unpaid order is not a sale until it is paid", async () => {
    await db.doc(`${root}/orders/o2`).set(order({ status: "open", total: 900 }));
    await new Promise((r) => setTimeout(r, 1500));
    expect(await entry("income-o2")).toBeUndefined();
    await db.doc(`${root}/orders/o2`).update({ status: "paid" });
    await settle(() => stat("month_2026-12"), (s) => s?.revenue === 8300, "month after o2 paid");
  });

  it("a changed total updates the entry and the totals", async () => {
    await db.doc(`${root}/orders/o1`).update({ total: 3000 });
    await settle(() => entry("income-o1"), (e) => e?.amount === 3000, "updated income entry");
    await settle(() => stat("month_2026-12"), (s) => s?.revenue === 8900, "month after total change");
  });

  it("cancelling removes the sale from the books", async () => {
    await db.doc(`${root}/orders/square_s1`).update({ status: "cancelled" });
    await settle(() => entry("income-square_s1"), (e) => e === undefined, "income entry removed");
    const m = await settle(() => stat("month_2026-12"), (s) => s?.revenue === 3900 && s?.fees === 0, "month after cancel");
    expect(m).toMatchObject({ orderCount: 2 });
    expect(m?.byChannel.square).toBeUndefined();
  });

  it("expenses and refunds entered by hand are totalled by category", async () => {
    await db.doc(`${root}/transactions/e1`).set({ type: "expense", amount: 1250, currency: "USD", date: "2026-12-07", categoryId: "materials", ...audit });
    await db.doc(`${root}/transactions/e2`).set({ type: "expense", amount: 400, currency: "USD", date: "2026-12-07", ...audit });
    await db.doc(`${root}/transactions/r1`).set({ type: "refund", amount: 300, currency: "USD", date: "2026-12-07", ...audit });
    await db.doc(`${root}/transactions/p1`).set({ type: "payout", amount: 99999, currency: "USD", date: "2026-12-07", ...audit });
    const day = await settle(() => stat("daily_2026-12-07"), (s) => s?.expenses === 1650 && s?.refunds === 300, "expense day");
    expect(day).toMatchObject({ revenue: 0, expensesByCategory: { materials: 1250, uncategorised: 400 } });
    expect(await settle(() => stat("month_2026-12"), (s) => s?.expenses === 1650, "month expenses")).toMatchObject({ revenue: 3900, refunds: 300 });
  });

  it("moving an entry to another month fixes both months", async () => {
    await db.doc(`${root}/transactions/e1`).update({ date: "2026-11-30" });
    await settle(() => stat("month_2026-11"), (s) => s?.expenses === 1250, "november gains it");
    await settle(() => stat("month_2026-12"), (s) => s?.expenses === 400, "december loses it");
    expect((await stat("daily_2026-12-07"))?.expensesByCategory).toEqual({ uncategorised: 400 });
  });

  it("deleting an entry removes it from the totals", async () => {
    await db.doc(`${root}/transactions/e2`).delete();
    await settle(() => stat("month_2026-12"), (s) => s?.expenses === 0, "expense removed");
  });

  it("a burst of orders at once still adds up", async () => {
    const batch = db.batch();
    for (let i = 0; i < 25; i++) batch.set(db.doc(`${root}/orders/burst-${i}`), order({ total: 100, placedAt: at("2026-10-10T18:00:00Z") }));
    await batch.commit();
    const m = await settle(() => stat("month_2026-10"), (s) => s?.revenue === 2500, "burst month total");
    expect(m).toMatchObject({ orderCount: 25 });
  });

  it("a client's order count and spend follow their orders", async () => {
    const client = async () => (await db.doc(`${root}/customers/c1`).get()).data();
    await db.doc(`${root}/customers/c1`).set({ name: "Avery Alder", ...audit });
    await db.doc(`${root}/customers/c2`).set({ name: "Blake Birch", ...audit });
    await db.doc(`${root}/orders/k1`).set(order({ total: 1000, customerId: "c1", placedAt: at("2026-09-01T18:00:00Z") }));
    await db.doc(`${root}/orders/k2`).set(order({ total: 2500, customerId: "c1", placedAt: at("2026-09-02T18:00:00Z") }));
    await db.doc(`${root}/orders/k3`).set(order({ total: 400, customerId: "c1", status: "open", placedAt: at("2026-09-03T18:00:00Z") }));
    await settle(client, (c) => c?.lifetimeSpend === 3500 && c?.orderCount === 2, "two paid orders counted, the unpaid one not");
    await db.doc(`${root}/orders/k2`).update({ status: "cancelled" });
    await settle(client, (c) => c?.lifetimeSpend === 1000 && c?.orderCount === 1, "cancelled order removed");
    await db.doc(`${root}/orders/k1`).update({ customerId: "c2" });
    await settle(client, (c) => c?.lifetimeSpend === 0 && c?.orderCount === 0, "order moved away from the first client");
    await settle(async () => (await db.doc(`${root}/customers/c2`).get()).data(), (c) => c?.lifetimeSpend === 1000 && c?.orderCount === 1, "and onto the second");
    // An order pointing at a client that does not exist is ignored, not created.
    await db.doc(`${root}/orders/k4`).set(order({ total: 100, customerId: "ghost", placedAt: at("2026-09-04T18:00:00Z") }));
    await new Promise((r) => setTimeout(r, 1200));
    expect((await db.doc(`${root}/customers/ghost`).get()).exists).toBe(false);
  });

  it("a person's list of businesses follows their membership", async () => {
    const mirror = async () => (await db.doc(`users/newbie/memberships/${B}`).get()).data();
    // Creating a business must not leave a half-written entry (one with no role) for anyone.
    const fresh = `${B}-fresh`;
    await db.doc(`businesses/${fresh}`).set({ name: "Fresh", currency: "USD", timezone: "UTC", ownerUid: "newbie", ...audit });
    await new Promise((r) => setTimeout(r, 1200));
    expect((await db.doc(`users/newbie/memberships/${fresh}`).get()).exists).toBe(false);
    await db.doc(`businesses/${fresh}/members/newbie`).set({ role: "owner", ...audit });
    expect(await settle(async () => (await db.doc(`users/newbie/memberships/${fresh}`).get()).data(), Boolean, "first owner listed")).toMatchObject({ role: "owner", businessName: "Fresh" });

    await db.doc(`${root}/members/newbie`).set({ role: "staff", ...audit });
    expect(await settle(mirror, Boolean, "membership listed")).toMatchObject({ role: "staff", businessName: "Ledger test" });
    await db.doc(`${root}/members/newbie`).update({ role: "owner" });
    await settle(mirror, (m) => m?.role === "owner", "role change carried over");
    await db.doc(root).update({ name: "Renamed Shop" });
    expect(await settle(mirror, (m) => m?.businessName === "Renamed Shop", "rename carried over")).toMatchObject({ role: "owner" });
    await db.doc(`${root}/members/newbie`).delete();
    await settle(mirror, (m) => m === undefined, "removed when they leave");
  });

  it("books stay separate between businesses", async () => {
    const other = `${B}-other`;
    await db.doc(`businesses/${other}`).set({ name: "Other", currency: "EUR", timezone: "UTC", ownerUid: "t", ...audit });
    await db.doc(`businesses/${other}/orders/x`).set(order({ total: 777, currency: "EUR" }));
    const s = await settle(async () => (await db.doc(`businesses/${other}/stats/month_2026-12`).get()).data(), (v) => v?.revenue === 777, "other business");
    expect(s).toMatchObject({ currency: "EUR", orderCount: 1 });
    expect((await stat("month_2026-12"))?.revenue).toBe(3900);
  });
});
