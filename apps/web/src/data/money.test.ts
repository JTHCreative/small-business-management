import { describe, expect, it } from "vitest";
import { addTotals, entriesForOrder, kept, localDay, summarize } from "@sbm/schema";
import { niceMax } from "../ui/ColumnChart";
import { buildPoints, csvCell, daysInMonth, entriesToCsv, periodRange, shiftMonth } from "./money";

describe("summarize", () => {
  const t = summarize([
    { type: "income", amount: 2400, orderId: "a", channel: "etsy" },
    { type: "income", amount: 1000, orderId: "b", channel: "etsy" },
    { type: "income", amount: 500 }, // entered by hand: income, but not an order
    { type: "fee", amount: 120 },
    { type: "expense", amount: 700, categoryId: "materials" },
    { type: "expense", amount: 300 },
    { type: "refund", amount: 200 },
    { type: "payout", amount: 99999 },
    { type: "expense", amount: 5000, deletedAt: new Date() },
  ]);
  it("totals each kind, ignoring payouts and deleted entries", () => {
    expect(t).toMatchObject({ revenue: 3900, refunds: 200, fees: 120, expenses: 1000, orderCount: 2 });
    expect(t.byChannel).toEqual({ etsy: { revenue: 3400, orderCount: 2 }, other: { revenue: 500, orderCount: 0 } });
    expect(t.expensesByCategory).toEqual({ materials: 700, uncategorised: 300 });
  });
  it("kept is what remains", () => expect(kept(t)).toBe(3900 - 200 - 120 - 1000));
  it("periods add up to the same as one pass", () => {
    const a = summarize([{ type: "income", amount: 100, orderId: "x", channel: "square" }, { type: "expense", amount: 40, categoryId: "c" }]);
    const b = summarize([{ type: "income", amount: 50, orderId: "y", channel: "square" }, { type: "expense", amount: 10, categoryId: "c" }, { type: "fee", amount: 5 }]);
    expect(addTotals([a, b])).toMatchObject({ revenue: 150, fees: 5, expenses: 50, orderCount: 2, byChannel: { square: { revenue: 150, orderCount: 2 } }, expensesByCategory: { c: 50 } });
    expect(addTotals([{ revenue: 10 }])).toMatchObject({ revenue: 10, refunds: 0, fees: 0 }); // older stats without newer fields
  });
});

describe("entriesForOrder", () => {
  const order = { total: 5000, fees: 175, currency: "USD", channel: "square" };
  it("only paid, shipped or completed orders are sales", () => {
    for (const status of ["paid", "shipped", "completed"] as const) expect(entriesForOrder("o", { ...order, status }, "2026-12-05").income?.amount).toBe(5000);
    for (const status of ["open", "cancelled", "refunded"] as const) expect(entriesForOrder("o", { ...order, status }, "2026-12-05")).toEqual({ income: null, fee: null });
    expect(entriesForOrder("o", { ...order, status: "paid", deletedAt: new Date() }, "2026-12-05").income).toBeNull();
  });
  it("adds a fee entry only when there is a fee", () => {
    expect(entriesForOrder("o", { ...order, status: "paid" }, "2026-12-05").fee).toMatchObject({ type: "fee", amount: 175, orderId: "o" });
    expect(entriesForOrder("o", { ...order, fees: 0, status: "paid" }, "2026-12-05").fee).toBeNull();
  });
});

describe("localDay", () => {
  it("uses the business's time zone, not UTC", () => {
    const lateEvening = new Date("2026-12-06T03:00:00Z");
    expect(localDay(lateEvening, "America/Los_Angeles")).toBe("2026-12-05");
    expect(localDay(lateEvening, "UTC")).toBe("2026-12-06");
    expect(localDay(new Date("2026-12-31T20:00:00Z"), "Australia/Sydney")).toBe("2027-01-01");
  });
});

describe("periods", () => {
  it("steps months across year ends", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-03", -14)).toBe("2025-01");
  });
  it("knows month lengths, including leap years", () => {
    expect([daysInMonth("2026-02"), daysInMonth("2028-02"), daysInMonth("2026-12"), daysInMonth("2026-04")]).toEqual([28, 29, 31, 30]);
    expect(periodRange({ kind: "month", key: "2028-02" })).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodRange({ kind: "year", key: "2026" })).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("lays out one point per day or month, zero where nothing happened", () => {
    const stats = [{ key: "2026-12-05", currency: "USD", revenue: 700, orderCount: 2 }] as never;
    const days = buildPoints({ kind: "month", key: "2026-12" }, stats);
    expect(days).toHaveLength(31);
    expect(days[4].totals).toMatchObject({ revenue: 700, orderCount: 2, fees: 0 });
    expect(days[0].totals.revenue).toBe(0);
    const months = buildPoints({ kind: "year", key: "2026" }, [{ key: "2026-12", currency: "USD", revenue: 9 }] as never);
    expect(months.map((m) => m.totals.revenue)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9]);
  });
});

describe("csv export", () => {
  it("quotes what needs quoting", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell(undefined)).toBe("");
  });
  it("stops a spreadsheet running a cell as a formula", () => {
    for (const bad of ["=HYPERLINK(\"http://x\")", "+1", "-1", "@SUM(A1)"]) expect(csvCell(bad).replace(/^"/, "")[0]).toBe("'");
  });
  it("writes money in and out in separate columns", () => {
    const base = { currency: "USD", source: "manual" as const, createdAt: new Date(), updatedAt: new Date(), createdBy: "u", updatedBy: "u" };
    const csv = entriesToCsv([
      { id: "1", type: "income", amount: 2400, date: "2026-12-05", orderId: "o1", channel: "etsy", ...base },
      { id: "2", type: "expense", amount: 1250, date: "2026-12-06", description: "Mailers, padded", categoryId: "c1", ...base },
    ], (id) => (id === "c1" ? "Shipping" : ""));
    expect(csv.split("\r\n")).toEqual([
      "Date,Type,Category,Description,Money in,Money out,Currency,Order,Channel",
      "2026-12-05,Money in,,,24.00,,USD,o1,etsy",
      '2026-12-06,Expense,Shipping,"Mailers, padded",,12.50,USD,,',
      "",
    ]);
  });
});

describe("niceMax", () => {
  it("rounds up to a clean axis top", () => {
    expect([niceMax(0), niceMax(7), niceMax(18), niceMax(24100), niceMax(100), niceMax(101), niceMax(460)]).toEqual([1, 10, 20, 25000, 100, 200, 500]);
  });
});
