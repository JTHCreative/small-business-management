/**
 * The orders list's date and tag filters, as plain data, with what each means
 * for the query (the part the server can do) and for each order (the rest).
 */

/** A month as "YYYY-MM", in the browser's local time. */
export type MonthKey = string;

export type DateFilter =
  | { kind: "any" }
  /** One or more whole months, not necessarily next to each other. */
  | { kind: "months"; months: MonthKey[] }
  /** Whole days, "YYYY-MM-DD", either end optional, both ends included. */
  | { kind: "range"; from: string; to: string };

export const ANY_DATE: DateFilter = { kind: "any" };

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const monthKey = (year: number, month: number): MonthKey => `${year}-${String(month + 1).padStart(2, "0")}`;
export const keyOfDate = (d: Date): MonthKey => monthKey(d.getFullYear(), d.getMonth());
function parseMonth(key: MonthKey): { year: number; month: number } {
  const [y, m] = key.split("-").map(Number);
  return { year: y, month: m - 1 };
}
/** "2026-03-09" as the start of that day, local time; undefined when empty or not a date. */
function parseDay(v: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? undefined : d;
}
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, -1);

/** A range whose start is after its end: shown as a mistake and ignored. */
export function isBadRange(f: DateFilter): boolean {
  if (f.kind !== "range") return false;
  const from = parseDay(f.from), to = parseDay(f.to);
  return Boolean(from && to && from > to);
}

/**
 * The span to ask the server for. For months that are not next to each other
 * this runs from the first to the last, and `matchesDate` drops the gaps.
 */
export function dateBounds(f: DateFilter): { from?: Date; to?: Date } {
  if (f.kind === "range") {
    if (isBadRange(f)) return {};
    const from = parseDay(f.from), to = parseDay(f.to);
    return { from, to: to && endOfDay(to) };
  }
  if (f.kind === "months" && f.months.length) {
    const sorted = [...f.months].sort();
    const first = parseMonth(sorted[0]), last = parseMonth(sorted[sorted.length - 1]);
    return { from: new Date(first.year, first.month, 1), to: new Date(last.year, last.month + 1, 1, 0, 0, 0, -1) };
  }
  return {};
}

/** Whether an order placed at `d` passes the date filter. */
export function matchesDate(f: DateFilter, d: Date | undefined): boolean {
  if (f.kind === "any" || (f.kind === "months" && f.months.length === 0)) return true;
  if (!d) return false;
  if (f.kind === "months") return f.months.includes(keyOfDate(d));
  const { from, to } = dateBounds(f);
  return (!from || d >= from) && (!to || d <= to);
}

export const isDateActive = (f: DateFilter) =>
  (f.kind === "months" && f.months.length > 0) || (f.kind === "range" && Boolean(f.from || f.to) && !isBadRange(f));

/** Short words for the filter button: "Mar 2026", "Mar–May 2026", "Jan, Mar 2026", "4 months", "1 Mar – 9 Apr 2026". */
export function dateLabel(f: DateFilter): string {
  if (f.kind === "months" && f.months.length) {
    const sorted = [...f.months].sort().map(parseMonth);
    const years = new Set(sorted.map((m) => m.year));
    if (years.size === 1) {
      const year = sorted[0].year;
      const ms = sorted.map((m) => m.month);
      const consecutive = ms.every((m, i) => i === 0 || m === ms[i - 1] + 1);
      if (ms.length === 1) return `${MONTH_NAMES[ms[0]]} ${year}`;
      if (consecutive) return `${MONTH_NAMES[ms[0]]}–${MONTH_NAMES[ms[ms.length - 1]]} ${year}`;
      if (ms.length <= 3) return `${ms.map((m) => MONTH_NAMES[m]).join(", ")} ${year}`;
    }
    return `${sorted.length} months`;
  }
  if (f.kind === "range" && !isBadRange(f) && (f.from || f.to)) {
    const from = parseDay(f.from), to = parseDay(f.to);
    const day = (d: Date, withYear: boolean) => `${d.getDate()} ${MONTH_NAMES[d.getMonth()]}${withYear ? ` ${d.getFullYear()}` : ""}`;
    if (from && to) return from.getFullYear() === to.getFullYear() ? `${day(from, false)} – ${day(to, true)}` : `${day(from, true)} – ${day(to, true)}`;
    if (from) return `From ${day(from, true)}`;
    if (to) return `Until ${day(to, true)}`;
  }
  return "Any date";
}

// ------------------------------------------------------------------ tags

export type TagMatch = "any" | "all";
export type TagFilter = { tags: string[]; match: TagMatch };
export const NO_TAGS: TagFilter = { tags: [], match: "any" };

/** Whether an order with these tags passes: any one of the chosen tags, or every one of them. */
export function matchesTags(f: TagFilter, orderTags: string[] | undefined): boolean {
  if (f.tags.length === 0) return true;
  const have = new Set(orderTags ?? []);
  return f.match === "all" ? f.tags.every((t) => have.has(t)) : f.tags.some((t) => have.has(t));
}

/** Firestore takes at most 30 values in one "contains any". */
export const MAX_TAG_FILTER = 30;
