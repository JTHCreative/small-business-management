/**
 * Keeps the books. Two jobs, each safe to run twice (Cloud Functions may
 * deliver an event more than once):
 *
 *  1. syncOrderEntries: an order's income and fee entries match the order.
 *  2. recompute: a day's and a month's totals match their ledger entries.
 *
 * Totals are always recomputed from the entries, never nudged up or down, so
 * a repeated or out-of-order event cannot leave them wrong.
 */
import { FieldValue, Timestamp, type DocumentData, type Firestore } from "firebase-admin/firestore";
import {
  dailyStatId, entriesForOrder, feeEntryId, incomeEntryId, isSale, localDay, monthOf, monthStatId, summarize,
  type DerivedEntry, type LedgerEntry, type OrderForLedger,
} from "@sbm/schema";

export const LEDGER = "system:ledger";
const COMPARED: (keyof DerivedEntry)[] = ["type", "amount", "currency", "date", "categoryId", "orderId", "channel"];

async function businessSettings(db: Firestore, businessId: string) {
  const snap = await db.doc(`businesses/${businessId}`).get();
  return { timezone: (snap.get("timezone") as string) || "UTC", currency: (snap.get("currency") as string) || "USD" };
}

/** Make the order's derived ledger entries exist, match, or be gone, as the order's state requires. */
export async function syncOrderEntries(db: Firestore, businessId: string, orderId: string, order: DocumentData | undefined): Promise<void> {
  const root = `businesses/${businessId}/transactions`;
  let wanted: ReturnType<typeof entriesForOrder> = { income: null, fee: null };
  if (order) {
    const placedAt = order.placedAt instanceof Timestamp ? order.placedAt.toDate() : null;
    if (placedAt && typeof order.total === "number") {
      const { timezone } = await businessSettings(db, businessId);
      wanted = entriesForOrder(orderId, order as OrderForLedger, localDay(placedAt, timezone));
    }
  }
  await Promise.all([
    reconcile(db, `${root}/${incomeEntryId(orderId)}`, wanted.income),
    reconcile(db, `${root}/${feeEntryId(orderId)}`, wanted.fee),
  ]);
}

async function reconcile(db: Firestore, path: string, wanted: DerivedEntry | null): Promise<void> {
  const ref = db.doc(path);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!wanted) {
      if (snap.exists) tx.delete(ref);
      return;
    }
    if (!snap.exists) {
      tx.set(ref, {
        ...wanted, auto: true, source: "manual",
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdBy: LEDGER, updatedBy: LEDGER,
      });
      return;
    }
    // Write only when something that matters differs; otherwise this would re-trigger itself forever.
    const current = snap.data()!;
    const same = current.auto === true && COMPARED.every((k) => current[k] === wanted[k]);
    if (!same) tx.update(ref, { ...wanted, auto: true, updatedAt: FieldValue.serverTimestamp(), updatedBy: LEDGER });
  });
}

/** The days whose totals an entry change can affect: where it was, and where it is now. */
export function affectedDays(before: DocumentData | undefined, after: DocumentData | undefined): string[] {
  const days = [before?.date, after?.date].filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d));
  return [...new Set(days)];
}

/** Recompute the totals for each given day and for the months they fall in. */
export async function recompute(db: Firestore, businessId: string, days: string[]): Promise<void> {
  if (days.length === 0) return;
  const { currency } = await businessSettings(db, businessId);
  const months = [...new Set(days.map(monthOf))];
  await Promise.all([
    ...days.map((day) => recomputeRange(db, businessId, currency, "daily", day, day, day)),
    ...months.map((m) => recomputeRange(db, businessId, currency, "month", m, `${m}-01`, `${m}-31`)),
  ]);
}

async function recomputeRange(
  db: Firestore, businessId: string, currency: string, period: "daily" | "month", key: string, from: string, to: string,
): Promise<void> {
  const entries = db.collection(`businesses/${businessId}/transactions`).where("date", ">=", from).where("date", "<=", to);
  const statRef = db.doc(`businesses/${businessId}/stats/${period === "daily" ? dailyStatId(key) : monthStatId(key)}`);
  // Read and write in one transaction, so two events landing together cannot
  // leave the totals reflecting only one of them.
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(entries);
    const totals = summarize(snap.docs.map((d) => d.data() as LedgerEntry));
    tx.set(statRef, { period, key, currency, ...totals, updatedAt: FieldValue.serverTimestamp() });
  });
}

/**
 * Recompute how many sales a client has and what they have spent, from their
 * orders. Recomputed, not incremented, so a repeated event cannot double count.
 */
export async function syncCustomerTotals(db: Firestore, businessId: string, customerId: string): Promise<void> {
  const ref = db.doc(`businesses/${businessId}/customers/${customerId}`);
  await db.runTransaction(async (tx) => {
    const [customer, orders] = await Promise.all([
      tx.get(ref),
      tx.get(db.collection(`businesses/${businessId}/orders`).where("customerId", "==", customerId)),
    ]);
    if (!customer.exists) return;
    const sales = orders.docs.filter((o) => !o.get("deletedAt") && !o.get("mergedInto") && isSale(o.get("status")));
    const lifetimeSpend = sales.reduce((n, o) => n + ((o.get("total") as number) ?? 0), 0);
    if (customer.get("lifetimeSpend") === lifetimeSpend && customer.get("orderCount") === sales.length) return;
    tx.update(ref, { lifetimeSpend, orderCount: sales.length });
  });
}

/** The clients whose totals an order change can affect: who it belonged to, and who it belongs to now. */
export function affectedCustomers(before: DocumentData | undefined, after: DocumentData | undefined): string[] {
  const ids = [before?.customerId, after?.customerId].filter((id): id is string => typeof id === "string" && id.length > 0 && !id.includes("/"));
  return [...new Set(ids)];
}
