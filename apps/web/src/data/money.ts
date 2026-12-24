import { useMemo } from "react";
import {
  deleteDoc, documentId, getDocs, limit, orderBy, query, setDoc, startAfter, updateDoc, where, type QueryConstraint,
} from "firebase/firestore";
import { addTotals, emptyTotals, type Category, type Stat, type Totals, type Transaction } from "@sbm/schema";
import type { Async } from "../lib/useAsync";
import { col, compact, newId, onCreate, onUpdate, ref, type WithId } from "./common";
import { useLiveQuery } from "./useLive";

export type TxType = Transaction["type"];
/** Entry types a person records by hand. Fees come from the sales platforms with their orders. */
export const MANUAL_TYPES: TxType[] = ["expense", "income", "refund", "payout"];
export const TYPE_LABEL: Record<TxType, string> = {
  income: "Money in", expense: "Expense", fee: "Platform fee", refund: "Refund", payout: "Payout",
};
/** Which way the money moved, for display. Payouts move money between your own accounts. */
export const direction = (t: TxType): 1 | -1 | 0 => (t === "income" ? 1 : t === "payout" ? 0 : -1);

export type Period = { kind: "month"; key: string } | { kind: "year"; key: string };

const pad = (n: number) => String(n).padStart(2, "0");
export const monthKeyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export function shiftMonth(key: string, by: number): string {
  const [y, m] = key.split("-").map(Number);
  return monthKeyOf(new Date(y, m - 1 + by, 1));
}
export function daysInMonth(key: string): number {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}
export function periodRange(p: Period): { from: string; to: string } {
  return p.kind === "month" ? { from: `${p.key}-01`, to: `${p.key}-${pad(daysInMonth(p.key))}` } : { from: `${p.key}-01-01`, to: `${p.key}-12-31` };
}
export function periodLabel(p: Period): string {
  if (p.kind === "year") return p.key;
  const [y, m] = p.key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export type Point = { key: string; label: string; long: string; totals: Totals };
export type PeriodStats = { totals: Totals; currency: string | null; points: Point[] };

/** Lay stats out as one point per day (month view) or per month (year view), filling gaps with zeros. */
export function buildPoints(p: Period, stats: Pick<Stat, "key" | "currency">[] & Partial<Totals>[]): Point[] {
  const byKey = new Map(stats.map((s) => [(s as Stat).key, s as Stat]));
  const at = (key: string) => ({ ...emptyTotals(), ...(byKey.get(key) ?? {}) }) as Totals;
  if (p.kind === "month") {
    const [y, m] = p.key.split("-").map(Number);
    return Array.from({ length: daysInMonth(p.key) }, (_, i) => {
      const key = `${p.key}-${pad(i + 1)}`;
      const date = new Date(y, m - 1, i + 1);
      return { key, label: String(i + 1), long: date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }), totals: at(key) };
    });
  }
  return Array.from({ length: 12 }, (_, i) => {
    const key = `${p.key}-${pad(i + 1)}`;
    const date = new Date(Number(p.key), i, 1);
    return { key, label: date.toLocaleDateString(undefined, { month: "short" }), long: date.toLocaleDateString(undefined, { month: "long", year: "numeric" }), totals: at(key) };
  });
}

/** Totals for a period, live. A month reads its own total plus its days; a year adds up its months. */
export function usePeriodStats(businessId: string, p: Period): Async<PeriodStats> {
  const prefix = p.kind === "month" ? "daily" : "month";
  const parts = useLiveQuery<Stat>(
    () => query(col(businessId, "stats"), where(documentId(), ">=", `${prefix}_${p.key}-`), where(documentId(), "<=", `${prefix}_${p.key}-~`)),
    [businessId, p.kind, p.key],
  );
  const month = useLiveQuery<Stat>(
    () => query(col(businessId, "stats"), where(documentId(), "==", `month_${p.kind === "month" ? p.key : "none"}`)),
    [businessId, p.kind, p.key],
  );
  return useMemo(() => {
    if (parts.status === "error") return parts;
    if (month.status === "error") return month;
    if (parts.status !== "ready" || month.status !== "ready") return { status: "loading" } as const;
    const whole = p.kind === "month" ? month.data[0] : undefined;
    const totals = whole ? ({ ...emptyTotals(), ...whole } as Totals) : addTotals(parts.data);
    return { status: "ready", data: { totals, currency: whole?.currency ?? parts.data[0]?.currency ?? null, points: buildPoints(p, parts.data) } } as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, month, p.kind, p.key]);
}

/** Totals for every month on the books added together, live. */
export function useAllTimeTotals(businessId: string): Async<Totals> {
  const months = useLiveQuery<Stat>(
    () => query(col(businessId, "stats"), where(documentId(), ">=", "month_"), where(documentId(), "<=", "month_~")), [businessId],
  );
  return useMemo(() => (months.status === "ready" ? { status: "ready", data: addTotals(months.data) } as const : months), [months]);
}

export function useTransactions(businessId: string, p: Period, type: TxType | undefined, pageSize: number) {
  const { from, to } = periodRange(p);
  return useLiveQuery<Transaction>(() => {
    const parts: QueryConstraint[] = type ? [where("type", "==", type)] : [];
    return query(col(businessId, "transactions"), ...parts, where("date", ">=", from), where("date", "<=", to), orderBy("date", "desc"), limit(pageSize + 1));
  }, [businessId, from, to, type, pageSize]);
}

export function useCategories(businessId: string) {
  return useLiveQuery<Category>(() => col(businessId, "categories"), [businessId]);
}

export type EntryInput = { type: TxType; amount: number; date: string; description?: string; categoryId?: string };

export async function createEntry(businessId: string, uid: string, currency: string, input: EntryInput) {
  await setDoc(ref(businessId, "transactions", newId(businessId, "transactions")), { ...compact(input), currency, ...onCreate(uid) });
}
export async function updateEntry(businessId: string, uid: string, id: string, input: EntryInput) {
  await updateDoc(ref(businessId, "transactions", id), {
    type: input.type, amount: input.amount, date: input.date, description: input.description ?? "", categoryId: input.categoryId ?? "", ...onUpdate(uid),
  });
}
export const deleteEntry = (businessId: string, id: string) => deleteDoc(ref(businessId, "transactions", id));

export async function addCategory(businessId: string, uid: string, name: string, kind: Category["kind"]) {
  await setDoc(ref(businessId, "categories", newId(businessId, "categories")), { name, kind, ...onCreate(uid) });
}

/** Every entry in a period, oldest first, fetched in pages so a busy year cannot time out. */
export async function fetchAllEntries(businessId: string, p: Period): Promise<WithId<Transaction>[]> {
  const { from, to } = periodRange(p);
  const out: WithId<Transaction>[] = [];
  let cursor: unknown[] | null = null;
  for (;;) {
    const parts: QueryConstraint[] = [where("date", ">=", from), where("date", "<=", to), orderBy("date", "asc"), orderBy(documentId(), "asc"), limit(500)];
    if (cursor) parts.push(startAfter(...cursor));
    const snap = await getDocs(query(col(businessId, "transactions"), ...parts));
    for (const d of snap.docs) out.push({ id: d.id, ...(d.data() as Transaction) });
    if (snap.size < 500) return out.filter((e) => !e.deletedAt);
    const last = snap.docs[snap.docs.length - 1];
    cursor = [last.get("date"), last.id];
  }
}

/** One spreadsheet cell. Quotes anything that needs it, and defuses cells a spreadsheet would run as a formula. */
export function csvCell(value: string | number | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "number") return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function entriesToCsv(entries: WithId<Transaction>[], categoryName: (id: string | undefined) => string): string {
  const header = ["Date", "Type", "Category", "Description", "Money in", "Money out", "Currency", "Order", "Channel"];
  const rows = entries.map((e) => {
    const amount = (e.amount / 100).toFixed(2);
    const dir = direction(e.type);
    return [e.date, TYPE_LABEL[e.type], categoryName(e.categoryId), e.description ?? "", dir > 0 ? amount : "", dir > 0 ? "" : amount,
      e.currency, e.orderId ?? "", e.channel ?? ""].map(csvCell).join(",");
  });
  return [header.join(","), ...rows].join("\r\n") + "\r\n";
}
