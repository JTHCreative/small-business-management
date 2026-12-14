import { describe, expect, it } from "vitest";
import { buildCatalog, stockState } from "./inventory";
import { computeTotals, nextSteps } from "./orders";

const at = new Date();
const audit = { createdAt: at, updatedAt: at, createdBy: "u", updatedBy: "u" };

describe("computeTotals", () => {
  it("adds lines, then discount, shipping and tax", () => {
    expect(computeTotals([{ quantity: 2, unitPrice: 1200 }, { quantity: 1, unitPrice: 7000 }], { discount: 500, shipping: 495, tax: 870 }))
      .toEqual({ subtotal: 9400, discount: 500, shipping: 495, tax: 870, total: 10265 });
  });
  it("defaults extras to zero and never discounts below zero", () => {
    expect(computeTotals([{ quantity: 1, unitPrice: 1000 }])).toEqual({ subtotal: 1000, discount: 0, shipping: 0, tax: 0, total: 1000 });
    expect(computeTotals([{ quantity: 1, unitPrice: 1000 }], { discount: 5000 }).total).toBe(0);
    expect(computeTotals([]).total).toBe(0);
  });
});

describe("nextSteps", () => {
  it("offers only forward moves, and none from a finished order", () => {
    expect(nextSteps("open").map((s) => s.to)).toEqual(["paid", "cancelled"]);
    expect(nextSteps("paid").map((s) => s.to)).toEqual(["shipped", "completed", "cancelled"]);
    expect(nextSteps("shipped").map((s) => s.to)).toEqual(["completed"]);
    for (const done of ["completed", "cancelled", "refunded"] as const) expect(nextSteps(done)).toEqual([]);
  });
});

describe("stockState", () => {
  it("is out when nothing is left anywhere", () => {
    expect(stockState([])).toBe("out");
    expect(stockState([{ quantity: 0, reorderPoint: 5 }, { quantity: 0 }])).toBe("out");
    expect(stockState([{ quantity: -2 }])).toBe("out");
  });
  it("is low at or below a reorder point, and ignores places with none set", () => {
    expect(stockState([{ quantity: 8, reorderPoint: 8 }])).toBe("low");
    expect(stockState([{ quantity: 9, reorderPoint: 8 }])).toBe("ok");
    expect(stockState([{ quantity: 1 }])).toBe("ok");
    expect(stockState([{ quantity: 1, reorderPoint: 0 }])).toBe("ok");
    expect(stockState([{ quantity: 50 }, { quantity: 2, reorderPoint: 5 }])).toBe("low");
  });
});

describe("buildCatalog", () => {
  const products = [
    { id: "p2", name: "Zebra pin", status: "active" as const, source: "manual" as const, ...audit },
    { id: "p1", name: "Corgi pin", status: "active" as const, source: "manual" as const, ...audit },
    { id: "gone", name: "Deleted", status: "active" as const, source: "manual" as const, ...audit, deletedAt: at },
  ];
  const variants = [
    { id: "v2", productId: "p2", sku: "Z-1", price: 1200, currency: "USD", source: "manual" as const, ...audit },
    { id: "v1b", productId: "p1", sku: "C-2", name: "Large", price: 1500, currency: "USD", source: "manual" as const, ...audit },
    { id: "v1a", productId: "p1", sku: "C-1", price: 1200, currency: "USD", source: "manual" as const, ...audit },
    { id: "orphan", productId: "nope", sku: "X", price: 1, currency: "USD", source: "manual" as const, ...audit },
    { id: "vgone", productId: "gone", sku: "G", price: 1, currency: "USD", source: "manual" as const, ...audit },
  ];
  const levels = [
    { id: "v1a_a", variantId: "v1a", locationId: "a", quantity: 3, reorderPoint: 5, source: "manual" as const, ...audit },
    { id: "v1a_b", variantId: "v1a", locationId: "b", quantity: 10, source: "manual" as const, ...audit },
    { id: "v2_a", variantId: "v2", locationId: "a", quantity: 4, source: "manual" as const, ...audit, deletedAt: at },
  ];
  const locations = [{ id: "b", name: "Stall", source: "manual" as const, ...audit }, { id: "a", name: "Home", source: "manual" as const, ...audit }];
  const c = buildCatalog(products, variants, levels, locations);

  it("joins, sorts, and drops deleted or orphaned records", () => {
    expect(c.rows.map((r) => r.variant.id)).toEqual(["v1a", "v1b", "v2"]);
    expect(c.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(c.locations.map((l) => l.name)).toEqual(["Home", "Stall"]);
  });
  it("totals stock across places and flags it", () => {
    const [a, b, z] = c.rows;
    expect([a.onHand, a.state]).toEqual([13, "low"]);
    expect([b.onHand, b.state]).toEqual([0, "out"]);
    expect([z.onHand, z.state]).toEqual([0, "out"]); // its only level was deleted
  });
});
