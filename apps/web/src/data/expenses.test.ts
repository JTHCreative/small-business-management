import { describe, expect, it } from "vitest";
import { costPerUnit, pinLineCosts, pinOrderTotal } from "@sbm/schema";

// The Nov 6 Olivia QY order from the planner: six 1.25 inch designs, 50 each, $152.79 shipping (DDP, no customs).
const design = (name: string, unitCost: number, mold: number) => ({ name, quantity: 50, unitCost, mold, backStamp: 400 });
const order = {
  manufacturer: "Olivia QY",
  lines: [design("Mini Aussie", 90, 7000), design("Husky", 62, 6000), design("German Shepherd", 62, 6000), design("Corgi", 50, 6000), design("Shiba Inu", 50, 6000), design("Pomeranian", 90, 7000)],
  shipping: 15279,
};

describe("pin order costs", () => {
  it("splits shipping across every pin and keeps setup with its design, as the planner does", () => {
    const husky = pinLineCosts(order).find((l) => l.name === "Husky")!;
    expect(Math.round(husky.perPin)).toBe(113); // reorder cost per pin: $1.13
    expect(Math.round(husky.perPinWithSetup)).toBe(241); // first order: $2.41
    expect(husky.setup).toBe(6400);
  });
  it("totals the pins, setup and shipping", () => {
    const pins = 50 * (90 + 62 + 62 + 50 + 50 + 90);
    const setup = 7000 * 2 + 6000 * 4 + 400 * 6;
    expect(pinOrderTotal(order)).toBe(pins + setup + 15279);
  });
  it("adds customs and tax to the shared cost", () => {
    const one = { lines: [{ name: "Mini Aussie 2 inch", quantity: 50, unitCost: 140, mold: 8000, backStamp: 2000, screenPrint: 1200 }], shipping: 5000, customs: 2430 };
    const [l] = pinLineCosts(one);
    expect(l.perPin).toBeCloseTo(140 + (5000 + 2430) / 50);
    expect(pinOrderTotal(one)).toBe(50 * 140 + 11200 + 5000 + 2430);
  });
});

describe("supplies", () => {
  it("works out a cost per unit", () => {
    expect(costPerUnit(765, { units: 70 })).toBeCloseTo(10.93); // 70 locking pin backs for $7.65
  });
});

describe("pin cost rows", () => {
  it("joins an unmatched line to a matched one of the same name, so a pin is one row", async () => {
    const { pinCostRows } = await import("./expenses");
    const po = (date: string, productId: string | undefined, unitCost: number, mold = 0) => ({
      id: date, date, type: "expense", amount: 0, currency: "USD",
      pinOrder: { manufacturer: "Olivia QY", lines: [{ name: "Mini Aussie 2 inch", quantity: 50, unitCost, mold, ...(productId ? { productId } : {}) }], shipping: 5000 },
    });
    const rows = pinCostRows([po("2026-09-08", undefined, 140, 8000), po("2026-11-07", "aussie", 140)] as never);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ productId: "aussie", ordered: 100, setup: 8000, lastOrdered: "2026-11-07" });
  });
});
