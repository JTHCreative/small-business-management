import { describe, expect, it } from "vitest";
import { averageMade, channelsSoldOn, feeRate, itemsSold, planProduct, planRows, planTags, productTypeOf, runningCosts, shopPlatforms, soldOfType, variantsNamed } from "./planning";

const make = { made: 113, setup: 128 };
const tags = new Map([["t-pins", "Pins"], ["t-boards", "Pin Boards"], ["t-stick", "Stickers"], ["t-best", "Best sellers"]]);

describe("price per product", () => {
  it("adds up every part of the cost and prices for the target margin after fees", () => {
    const p = planProduct(make, 1200, { packing: 108, running: 5000, items: 100, feeRate: 0.1, margin: 0.5 });
    expect(p).toMatchObject({ running: 50, cost: 399 });
    expect(p.breakEven).toBe(444); // 3.99 / 0.9
    expect(p.suggested).toBe(1000); // 3.99 / 0.4 = 9.975, up to the next 50 cents
    expect(p.profit).toBeCloseTo(1200 * 0.9 - 399);
    expect(p.margin).toBeCloseTo(681 / 1200);
  });
  it("the suggested price really leaves at least the target", () => {
    const a = { packing: 108, running: 7777, items: 31, feeRate: 0.065, margin: 0.6 };
    expect(planProduct(make, planProduct(make, 0, a).suggested!, a).margin).toBeGreaterThanOrEqual(0.6);
  });
  it("suggests nothing when fees and margin leave no room, and copes with no sales and a zero price", () => {
    const p = planProduct(make, 0, { packing: 0, running: 5000, items: 0, feeRate: 0.4, margin: 0.6 });
    expect(p.suggested).toBeUndefined();
    expect(p.margin).toBeUndefined();
    expect(p.running).toBe(0);
  });
});

describe("what kind of product it is", () => {
  it("goes by tag, then category, then name, and never takes a pin board for a pin", () => {
    expect(productTypeOf({ name: "Corgi", tagIds: ["t-best", "t-pins"] }, tags)).toBe("pins");
    expect(productTypeOf({ name: "Corgi pin", tagIds: ["t-stick"] }, tags)).toBe("stickers");
    expect(productTypeOf({ name: "Large", tagIds: ["t-boards"] }, tags)).toBe("boards");
    expect(productTypeOf({ name: "Large", groupId: "t-boards" }, tags)).toBe("boards");
    expect(productTypeOf({ name: "Corgi", category: "Enamel Pins", tagIds: ["t-best"] }, tags)).toBe("pins");
    expect(productTypeOf({ name: "Small pin board" }, tags)).toBe("boards");
    expect(productTypeOf({ name: "Shopping spinner" }, tags)).toBeUndefined();
  });
});

describe("what goes into it", () => {
  it("leaves out costs already counted per product", () => {
    expect(runningCosts({ "pin-production": 9, packaging: 9, postage: 9, stickers: 9, ads: 2500, mine: 3000 }))
      .toEqual([{ id: "mine", amount: 3000 }, { id: "ads", amount: 2500 }]);
  });
  it("counts items on real sales only, once each, and by type", () => {
    const orders = [
      { status: "completed" as const, itemCount: 3, items: [{ name: "Corgi", quantity: 2, variantId: "v1" }, { name: "Dog sticker", quantity: 1 }] },
      { status: "paid" as const },
      { status: "refunded" as const, itemCount: 5, items: [{ name: "Dog sticker", quantity: 5 }] },
      { status: "completed" as const, itemCount: 3, mergedInto: "x", items: [{ name: "Dog sticker", quantity: 3 }] },
    ];
    expect(itemsSold(orders)).toBe(4);
    expect(soldOfType(orders, "stickers", new Map([["v1", "pins"]]))).toBe(1);
    expect(soldOfType(orders, "pins", new Map([["v1", "pins"]]))).toBe(2);
  });
  it("averages stickers and boards over those sold or in stock, and never pins", () => {
    expect(averageMade("stickers", { stickers: 10000 }, 30, 70)).toBe(100);
    expect(averageMade("boards", { "pin-boards": 10000 }, 0, 0)).toBeUndefined();
    expect(averageMade("pins", { "pin-production": 10000 }, 30, 70)).toBeUndefined();
  });
  it("lists the type's products with their own price, preferring pin orders, then Inventory's cost, then the average", () => {
    const row = (product: string, id: string, price: number, extra: { cost?: number; status?: string } = {}) => ({
      product: { id: product, name: product, status: extra.status ?? "active", tagIds: ["t-pins"] }, variant: { id, sku: id, price, cost: extra.cost } });
    const pins = [{ productId: "husky", name: "Husky", manufacturer: "M", ordered: 50, setup: 6400, perPin: 113, lastOrdered: "2026-12-01" }];
    const rows = planRows([row("husky", "gold", 1200, { cost: 999 }), row("husky", "silver", 1000), row("corgi", "c", 900, { cost: 200 }), row("pug", "p", 900), row("old", "o", 1, { status: "archived" })] as never,
      "pins", tags, pins, undefined);
    expect(rows.map((r) => [r.name, r.price, r.make?.made, r.make?.setup])).toEqual([
      ["husky · gold", 1200, 113, 128], ["husky · silver", 1000, 113, 128], ["corgi", 900, 200, 0], ["pug", 900, undefined, undefined]]);
    expect(planRows([row("pug", "p", 900)] as never, "pins", tags, [], 77)[0].make).toEqual({ made: 77, setup: 0, from: "average" });
  });
  it("works out each platform's own fees", () => {
    const o = (channel: "etsy" | "square", total: number, fees: number, extra = {}) => ({ status: "completed" as const, channel, total, fees, ...extra });
    const orders = [o("etsy", 1000, 100), o("square", 3000, 100), o("etsy", 9000, 0, { mergedInto: "x" })];
    expect(feeRate(orders)).toBe(0.05);
    expect(feeRate(orders, "etsy")).toBe(0.1);
    expect(feeRate(orders, "website")).toBeUndefined();
  });
  it("tags a product with its platforms and its own tags, once each", () => {
    const names = new Map([...tags, ["t-etsy", "etsy"], ["t-web", "Website"]]);
    const soldOn = channelsSoldOn([
      { status: "completed", channel: "etsy", items: [{ name: "a", quantity: 1, variantId: "v" }] },
      { status: "cancelled", channel: "market", items: [{ name: "a", quantity: 1, variantId: "v" }] },
    ], [{ product: { id: "p", name: "a" }, variant: { id: "v" } }] as never, new Map());
    expect(planTags({ product: { tagIds: ["t-pins", "t-best", "t-etsy", "t-web"], source: "square" }, variant: { id: "v" } } as never, names, soldOn).map((t) => t.name))
      .toEqual(["Square", "Etsy", "Website", "Best sellers"]);
  });
  it("matches long Etsy titles to Inventory by name", () => {
    const names = ["Corgi pin", "Aussie pin", "Mini Aussie pin", "Shiba Inu pin", "Corgi sticker", "Sleepy Pug pin", "Happy Pug pin", "Great Dane pin"];
    const rows = names.map((name) => ({ product: { id: name, name }, variant: { id: name } })) as never;
    const types = new Map(names.map((n) => [n, n.endsWith("sticker") ? "stickers" as const : "pins" as const]));
    const match = (title: string) => variantsNamed(title, rows, types);
    expect(match("Corgi Enamel Pin, Dog Lover Gift – Color: Gold")).toEqual(["Corgi pin"]);
    expect(match("Vinyl Corgi Sticker")).toEqual(["Corgi sticker"]);
    expect(match("Mini Aussie Enamel Pins | Dog Mom")).toEqual(["Mini Aussie pin"]);
    expect(match("SHIBA INU lapel pin")).toEqual(["Shiba Inu pin"]);
    expect(match("Dane pin")).toEqual(["Great Dane pin"]);
    expect(match("Pug pin")).toEqual([]); // two pugs: can't tell which
    expect(match("Enamel pin")).toEqual([]);
    expect(match("Custom pet portrait")).toEqual([]);
  });
  it("offers every platform with a sale", () => {
    expect(shopPlatforms([{ status: "completed", channel: "etsy" }, { status: "cancelled", channel: "website" }, { status: "paid", channel: "other" }]).map((t) => t.name)).toEqual(["Etsy"]);
  });
});
