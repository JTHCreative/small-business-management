/**
 * Bookkeeping rules shared by the server (which keeps the books), the seed
 * script, and the app. Pure functions only: no Firestore, no clock.
 */
import type { OrderStatus } from "./sales";

/** An order counts as a sale once it is paid, and stops counting if cancelled or refunded. */
export const SALE_STATUSES: readonly OrderStatus[] = ["paid", "shipped", "completed"];
export const isSale = (status: OrderStatus) => SALE_STATUSES.includes(status);

/** The calendar day (YYYY-MM-DD) an instant falls on in the business's own time zone. */
export function localDay(instant: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

export const monthOf = (day: string) => day.slice(0, 7);
export const dailyStatId = (day: string) => `daily_${day}`;
export const monthStatId = (month: string) => `month_${month}`;
/** Document ids of the entries the server derives from an order. */
export const incomeEntryId = (orderId: string) => `income-${orderId}`;
export const feeEntryId = (orderId: string) => `fee-${orderId}`;

export type LedgerEntry = {
  type: "income" | "expense" | "fee" | "payout" | "refund";
  /** Always a positive amount in minor units; the type says which way the money moved. */
  amount: number;
  categoryId?: string;
  orderId?: string;
  channel?: string;
  deletedAt?: unknown;
};

export type Totals = {
  /** Money taken for sales. */
  revenue: number;
  /** Money given back to customers. */
  refunds: number;
  /** What the sales platforms kept. */
  fees: number;
  /** What the business spent. */
  expenses: number;
  /** Number of orders that counted as sales. */
  orderCount: number;
  byChannel: Record<string, { revenue: number; orderCount: number }>;
  expensesByCategory: Record<string, number>;
};

export const UNCATEGORISED = "uncategorised";
export const emptyTotals = (): Totals => ({
  revenue: 0, refunds: 0, fees: 0, expenses: 0, orderCount: 0, byChannel: {}, expensesByCategory: {},
});

/** Add up a set of ledger entries. Payouts are money moving between your own accounts, so they are not counted. */
export function summarize(entries: Iterable<LedgerEntry>): Totals {
  const t = emptyTotals();
  for (const e of entries) {
    if (e.deletedAt) continue;
    switch (e.type) {
      case "income": {
        t.revenue += e.amount;
        if (e.orderId) t.orderCount += 1;
        const key = e.channel ?? "other";
        const c = (t.byChannel[key] ??= { revenue: 0, orderCount: 0 });
        c.revenue += e.amount;
        if (e.orderId) c.orderCount += 1;
        break;
      }
      case "refund": t.refunds += e.amount; break;
      case "fee": t.fees += e.amount; break;
      case "expense": {
        t.expenses += e.amount;
        const key = e.categoryId || UNCATEGORISED;
        t.expensesByCategory[key] = (t.expensesByCategory[key] ?? 0) + e.amount;
        break;
      }
      case "payout": break;
    }
  }
  return t;
}

/** Combine totals from several periods, e.g. twelve months into a year. */
export function addTotals(list: Iterable<Partial<Totals>>): Totals {
  const t = emptyTotals();
  for (const s of list) {
    t.revenue += s.revenue ?? 0; t.refunds += s.refunds ?? 0; t.fees += s.fees ?? 0;
    t.expenses += s.expenses ?? 0; t.orderCount += s.orderCount ?? 0;
    for (const [k, v] of Object.entries(s.byChannel ?? {})) {
      const c = (t.byChannel[k] ??= { revenue: 0, orderCount: 0 });
      c.revenue += v.revenue; c.orderCount += v.orderCount;
    }
    for (const [k, v] of Object.entries(s.expensesByCategory ?? {})) t.expensesByCategory[k] = (t.expensesByCategory[k] ?? 0) + v;
  }
  return t;
}

/** What is left after refunds, platform fees and expenses. */
export const kept = (t: Pick<Totals, "revenue" | "refunds" | "fees" | "expenses">) =>
  t.revenue - (t.refunds ?? 0) - t.fees - t.expenses;

export type OrderForLedger = { status: OrderStatus; total: number; fees?: number; currency: string; channel: string; deletedAt?: unknown; mergedInto?: string };
export type DerivedEntry = { type: "income" | "fee"; amount: number; currency: string; date: string; categoryId: string; orderId: string; channel: string; description: string };

/**
 * The ledger entries an order should have right now. An order that is not a
 * sale (unpaid, cancelled, refunded, deleted) has none.
 */
export function entriesForOrder(orderId: string, order: OrderForLedger, day: string): { income: DerivedEntry | null; fee: DerivedEntry | null } {
  if (order.deletedAt || !isSale(order.status)) return { income: null, fee: null };
  const base = { currency: order.currency, date: day, orderId, channel: order.channel };
  return {
    // A merged copy of a sale recorded elsewhere is not a second sale, but its own fee was still charged.
    income: order.mergedInto ? null : { ...base, type: "income", amount: order.total, categoryId: "sales", description: `Order ${orderId}` },
    fee: order.fees && order.fees > 0
      ? { ...base, type: "fee", amount: order.fees, categoryId: "platform-fees", description: `${order.channel} fee` }
      : null,
  };
}
