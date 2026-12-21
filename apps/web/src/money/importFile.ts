import { z } from "zod";
import { pinOrder, pinOrderTotal, supply, type PinOrder, type Supply } from "@sbm/schema";

/*
 * A file of expenses to bring in at once (from a spreadsheet, say). Amounts are
 * in minor units (cents), as the app stores them. A pin order's amount is
 * worked out from its lines, so it can be left out.
 */
export const importedExpense = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(1).max(500),
  categoryId: z.string().min(1).max(100),
  vendor: z.string().max(200).optional(),
  amount: z.number().int().nonnegative().optional(),
  pinOrder: pinOrder.optional(),
  supply: supply.optional(),
  /** Why this entry is here or where it came from, shown in the preview only. */
  source: z.string().max(300).optional(),
}).refine((e) => e.pinOrder || (e.amount !== undefined && e.amount > 0), { message: "needs an amount above zero, or a pin order" });
export type ImportedExpense = z.infer<typeof importedExpense>;

export const importFile = z.object({
  kind: z.literal("sbm-expenses"),
  version: z.literal(1),
  expenses: z.array(importedExpense).min(1).max(500),
});

/** Read a file's text: the expenses in it, or what is wrong with it in plain words. */
export function parseImport(text: string): { expenses: ImportedExpense[] } | { error: string } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { error: "That file isn't an expenses file (it isn't JSON)." }; }
  const parsed = importFile.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length ? ` (at ${issue.path.join(" › ")})` : "";
    return { error: `That file couldn't be read: ${issue.message}${where}.` };
  }
  return { expenses: parsed.data.expenses };
}

/** What an imported expense will be saved for. */
export const importedAmount = (e: ImportedExpense) => (e.pinOrder ? pinOrderTotal(e.pinOrder) : e.amount!);

const words = (s: string) => s.toLowerCase().replace(/\b(pins?|enamel|standard|large|edition|inch|in)\b|[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !/^\d/.test(w));

/**
 * The inventory product a pin on a file most likely is: one whose name holds
 * every word of the pin's (sizes and words like "pin" aside), or the reverse.
 * Undefined when none or several fit, so a person picks.
 */
export function matchProduct(name: string, products: { id: string; name: string }[]): string | undefined {
  const want = words(name);
  if (want.length === 0) return undefined;
  const fits = products.filter((p) => {
    const have = words(p.name);
    return have.length > 0 && (want.every((w) => have.includes(w)) || have.every((w) => want.includes(w)));
  });
  return fits.length === 1 ? fits[0].id : undefined;
}

/** Whether an expense already recorded looks like this one: same day, same amount. */
export function isLikelyDuplicate(e: ImportedExpense, existing: { date: string; amount: number; deletedAt?: unknown }[]): boolean {
  const amount = importedAmount(e);
  return existing.some((x) => !x.deletedAt && x.date === e.date && x.amount === amount);
}

export type { PinOrder, Supply };
