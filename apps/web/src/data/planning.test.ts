import { describe, expect, it } from "vitest";
import { itemsSold, parsePercent, planPin, planRows, runningCosts } from "./planning";

const pin = { perPin: 113, setup: 6400, ordered: 50 };

describe("price per pin", () => {
  it("adds up every part of the cost and prices for the target margin after fees", () => {
    const p = planPin(pin, 1200, { packing: 108, running: 5000, items: 100, feeRate: 0.1, margin: 0.5 });
    expect(p).toMatchObject({ made: 113, setup: 128, packing: 108, running: 50, cost: 399 });
    expect(p.breakEven).toBe(444); // 3.99 / 0.9
    expect(p.suggested).toBe(1000); // 3.99 / 0.4 = 9.975, up to the next 50 cents
    expect(p.profit).toBeCloseTo(1200 * 0.9 - 399);
    expect(p.margin).toBeCloseTo(681 / 1200);
  });
  it("the suggested price really leaves at least the target", () => {
    const a = { packing: 108, running: 7777, items: 31, feeRate: 0.065, margin: 0.6 };
    expect(planPin(pin, planPin(pin, undefined, a).suggested, a).margin).toBeGreaterThanOrEqual(0.6);
  });
  it("suggests nothing when fees and margin leave no room, and copes with no sales and no price", () => {
    const p = planPin(pin, undefined, { packing: 0, running: 5000, items: 0, feeRate: 0.4, margin: 0.6 });
    expect(p.suggested).toBeUndefined();
    expect(p.profit).toBeUndefined();
    expect(p.running).toBe(0);
  });
});

describe("what goes into it", () => {
  it("leaves out costs already counted per pin or belonging to other products", () => {
    expect(runningCosts({ "pin-production": 9, packaging: 9, postage: 9, stickers: 9, ads: 2500, mine: 3000 }))
      .toEqual([{ id: "mine", amount: 3000 }, { id: "ads", amount: 2500 }]);
  });
  it("counts items on real sales only, once each", () => {
    expect(itemsSold([
      { status: "completed", itemCount: 3 }, { status: "paid" }, { status: "open", itemCount: 5 },
      { status: "refunded", itemCount: 5 }, { status: "completed", itemCount: 3, mergedInto: "x" },
    ])).toBe(4);
  });
  it("gives each version of a pin its own price", () => {
    const row = { ...pin, productId: "husky", name: "Husky", manufacturer: "M", lastOrdered: "2026-12-01" };
    const v = (id: string, price: number) => ({ product: { id: "husky", name: "Husky pin" }, variant: { id, sku: id, price } });
    expect(planRows([row], [v("gold", 1200), v("silver", 1000)] as never).map((r) => [r.name, r.price]))
      .toEqual([["Husky pin · gold", 1200], ["Husky pin · silver", 1000]]);
    expect(planRows([{ ...row, productId: undefined }], []).map((r) => [r.name, r.price])).toEqual([["Husky", undefined]]);
  });
  it("reads percentages and refuses typos", () => {
    expect(parsePercent("6.5%")).toBeCloseTo(0.065);
    expect(parsePercent("100")).toBeNull();
    expect(parsePercent("abc")).toBeNull();
  });
});
