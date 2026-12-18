/** Money is stored as integer minor units (cents). */
export function money(minor: number, currency = "USD", opts: { whole?: boolean } = {}): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: opts.whole ? 0 : 2,
    minimumFractionDigits: opts.whole ? 0 : 2,
  }).format(minor / 100);
}

export function toDate(v: unknown): Date | undefined {
  if (v instanceof Date) return v;
  if (v && typeof (v as { toDate?: unknown }).toDate === "function") return (v as { toDate(): Date }).toDate();
  return undefined;
}

/** A YYYY-MM-DD string as a local date (not shifted by time zone). */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function shortDate(d: Date | undefined): string {
  return d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
}

export function shortDateTime(d: Date | undefined): string {
  return d ? d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
}

/** Whole days from today until the given day; negative when past. */
export function daysUntil(day: string, today = new Date()): number {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((parseDay(day).getTime() - start.getTime()) / 86_400_000);
}

export function relativeDay(day: string, today = new Date()): string {
  const n = daysUntil(day, today);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

export function monthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const SMALL = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** A count as a word for headlines ("six orders"), digits past twelve. */
export function countWord(n: number): string {
  return SMALL[n] ?? n.toLocaleString();
}
