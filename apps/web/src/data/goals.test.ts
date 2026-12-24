import { describe, expect, it } from "vitest";
import { emptyTotals, goal } from "@sbm/schema";
import { goalActual, targetFor } from "./goals";

describe("goals", () => {
  const totals = { ...emptyTotals(), revenue: 10000, fees: 1000, expenses: 4000, orderCount: 7 };
  it("measures each kind of goal from the books", () => {
    expect(goalActual("itemsSold", totals, 12)).toBe(12);
    expect(goalActual("orders", totals, 12)).toBe(7);
    expect(goalActual("sales", totals, 12)).toBe(10000);
    expect(goalActual("profit", totals, 12)).toBe(5000);
    expect(goalActual("margin", totals, 12)).toBe(50);
    expect(goalActual("margin", emptyTotals(), 0)).toBeUndefined();
  });
  it("keeps monthly and yearly targets apart, except the share of each sale", () => {
    const goals = [{ metric: "itemsSold", every: "month", target: 100 }, { metric: "margin", every: "month", target: 55 }] as const;
    expect(targetFor([...goals], "itemsSold", "month")).toBe(100);
    expect(targetFor([...goals], "itemsSold", "year")).toBeUndefined();
    expect(targetFor([...goals], "margin", "year")).toBe(55);
  });
  it("refuses a percentage of 100 or more", () => {
    const g = { every: "month", createdAt: new Date(), updatedAt: new Date(), createdBy: "a", updatedBy: "a" };
    expect(goal.safeParse({ ...g, metric: "margin", target: 100 }).success).toBe(false);
    expect(goal.safeParse({ ...g, metric: "orders", target: 100 }).success).toBe(true);
  });
});
