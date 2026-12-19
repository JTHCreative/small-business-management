import { describe, expect, it } from "vitest";
import { itemKey, summarizeItems } from "@sbm/schema";
import { mapOrder, type SqOrder } from "../src/square/map";

describe("order item summary", () => {
  it("adds quantities and joins lines for the same item", () => {
    const s = summarizeItems([
      { name: "Moon pin", quantity: 2, variantId: "square_V1" },
      { name: "Moon pin", quantity: 1, variantId: "square_V1" },
      { name: "Sticker – Large", quantity: 4 },
    ]);
    expect(s.itemCount).toBe(7);
    expect(s.items).toEqual([{ name: "Moon pin", quantity: 3, variantId: "square_V1" }, { name: "Sticker – Large", quantity: 4 }]);
    expect(s.itemKeys).toEqual(["square_V1", "name:sticker – large"]);
  });

  it("keys unlinked items by lowercased name", () => {
    expect(itemKey({ name: "  Moon Pin " })).toBe("name:moon pin");
  });

  it("is empty for an order with no lines", () => {
    expect(summarizeItems([])).toEqual({ itemCount: 0, items: [], itemKeys: [] });
  });

  it("is written onto a mapped Square order", () => {
    const o: SqOrder = {
      id: "O1", state: "COMPLETED", created_at: "2026-01-01T00:00:00Z", total_money: { amount: 2400, currency: "USD" },
      line_items: [{ uid: "a", name: "Moon pin", quantity: "2", catalog_object_id: "V1", base_price_money: { amount: 1200, currency: "USD" } }],
    } as SqOrder;
    const m = mapOrder(o, new Map(), "USD");
    expect(m?.data.itemCount).toBe(2);
    expect(m?.data.itemKeys).toEqual(["square_V1"]);
  });
});
