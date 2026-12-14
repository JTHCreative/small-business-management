/**
 * Read a typed amount ("12", "12.5", "$1,234.50") as integer minor units.
 * Returns null for anything that is not a plain non-negative amount with at
 * most two decimals, so a typo never becomes a wrong number.
 */
export function parseMoney(input: string): number | null {
  const typed = input.trim().replace(/^\$/, "");
  // Commas are accepted only as proper thousands separators, so "12,5" is a typo, not 12500.
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(typed)) return null;
  const cleaned = typed.replace(/,/g, "");
  const [whole, frac = ""] = cleaned.split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Minor units as a plain editable string, e.g. 1250 -> "12.50". */
export function moneyInput(minor: number | undefined): string {
  return minor === undefined ? "" : (minor / 100).toFixed(2);
}

/** A whole number from a text field, or null. */
export function parseCount(input: string, opts: { allowNegative?: boolean } = {}): number | null {
  const t = input.trim();
  if (!(opts.allowNegative ? /^-?\d+$/ : /^\d+$/).test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}
