import { describe, expect, it } from "vitest";
import { importedAmount, isLikelyDuplicate, matchProduct, parseImport } from "./importFile";

const file = (expenses: unknown[]) => JSON.stringify({ kind: "sbm-expenses", version: 1, expenses });
const order = { date: "2026-11-07", description: "Pin order", categoryId: "pin-production", vendor: "Olivia QY",
  pinOrder: { manufacturer: "Olivia QY", lines: [{ name: "Husky", quantity: 50, unitCost: 62, mold: 6000, backStamp: 400 }], shipping: 2546 } };

describe("parseImport", () => {
  it("reads a file of expenses", () => {
    const r = parseImport(file([order, { date: "2026-11-11", description: "Pin backs", categoryId: "packaging", amount: 765, supply: { units: 70 } }]));
    expect("expenses" in r && r.expenses.length).toBe(2);
  });
  it("says plainly what is wrong", () => {
    expect(parseImport("not json")).toEqual({ error: "That file isn't an expenses file (it isn't JSON)." });
    const r = parseImport(file([{ date: "Nov 7", description: "x", categoryId: "ads", amount: 100 }]));
    expect("error" in r && r.error).toMatch(/expenses › 0 › date/);
    const noAmount = parseImport(file([{ date: "2026-11-07", description: "x", categoryId: "ads" }]));
    expect("error" in noAmount && noAmount.error).toMatch(/amount/);
    expect("error" in parseImport(JSON.stringify({ expenses: [] }))).toBe(true);
  });
});

describe("importedAmount", () => {
  it("is a pin order's total, or the amount given", () => {
    expect(importedAmount(order as never)).toBe(50 * 62 + 6400 + 2546);
    expect(importedAmount({ amount: 765 } as never)).toBe(765);
  });
});

describe("matchProduct", () => {
  const products = [{ id: "a", name: "Mini Aussie pin" }, { id: "b", name: "Husky pin" }, { id: "c", name: "German Shepherd pin" }, { id: "d", name: "Shepherd mix pin" }];
  it("matches on the words of the name, sizes aside", () => {
    expect(matchProduct("Husky", products)).toBe("b");
    expect(matchProduct("Mini Aussie 2 inch", products)).toBe("a");
    expect(matchProduct("German Shepherd standard (1.25 inch)", products)).toBe("c");
  });
  it("leaves it to a person when nothing or several fit", () => {
    expect(matchProduct("Pomeranian", products)).toBeUndefined();
    expect(matchProduct("Shepherd", products)).toBeUndefined();
  });
});

describe("isLikelyDuplicate", () => {
  it("flags an expense with the same day and amount", () => {
    const pins = { date: "2026-11-11", description: "Pin backs", categoryId: "packaging", amount: 765 };
    expect(isLikelyDuplicate(pins, [{ date: "2026-11-11", amount: 765 }])).toBe(true);
    expect(isLikelyDuplicate(pins, [{ date: "2026-11-12", amount: 765 }])).toBe(false);
    expect(isLikelyDuplicate(pins, [{ date: "2026-11-11", amount: 765, deletedAt: 1 }])).toBe(false);
  });
});
