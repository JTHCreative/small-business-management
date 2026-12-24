import { describe, expect, it } from "vitest";
import { averagePacking, packingGroupOf, packingGroups } from "./packing";

const own = (id: string, amount: number | undefined, tagIds: string[]) => ({ id, name: id, amount, tagIds });

describe("packing and postage groups", () => {
  it("starts with pins averaged, boards free and stickers at a dollar, and keeps saved changes", () => {
    expect(packingGroups([]).map((g) => [g.name, g.amount])).toEqual([["Pins", undefined], ["Pin boards", 0], ["Stickers", 100]]);
    const saved = packingGroups([own("z", 5, ["t"]), own("a", 5, ["t"]), { ...own("pins", 450, []), name: "Boxed pins" }] as never);
    expect(saved.map((g) => g.name)).toEqual(["Boxed pins", "Pin boards", "Stickers", "a", "z"]);
    expect(saved[0]).toMatchObject({ starter: "pins", amount: 450 });
  });
  it("puts a product in the group with its tag, the dearest if several, else the one for its kind", () => {
    const groups = packingGroups([own("small", 200, ["mini"]), own("big", 700, ["large"])] as never);
    expect(packingGroupOf({ tagIds: ["mini", "large"] }, "pins", groups)?.id).toBe("big");
    expect(packingGroupOf({ tagIds: ["mini"] }, "stickers", groups)?.id).toBe("small");
    expect(packingGroupOf({ tagIds: ["other"] }, "stickers", groups)?.id).toBe("stickers");
    expect(packingGroupOf({}, undefined, groups)).toBeUndefined();
    expect(packingGroupOf({ tagIds: ["mini"], packingCost: 0 }, "pins", groups)).toMatchObject({ id: "small", amount: 0 });
  });
  it("averages what set amounts leave over the other items sold", () => {
    const groups = packingGroups([]);
    const [pins, boards] = groups;
    const map = new Map([["p", pins], ["b", boards]]);
    const orders = [
      { status: "completed" as const, itemCount: 45, items: [{ name: "Corgi", quantity: 40, variantId: "p" }, { name: "Board", quantity: 5, variantId: "b" }] },
      { status: "completed" as const, itemCount: 20, items: [{ name: "Moon sticker", quantity: 20 }] },
      { status: "refunded" as const, itemCount: 9, items: [{ name: "Moon sticker", quantity: 9 }] },
    ];
    // $100 spent, less 20 stickers at $1, over 40 pins; the 5 boards take nothing.
    expect(averagePacking({ packaging: 5000, "backing-cards": 1000, postage: 4000, ads: 9 }, orders, map, groups)).toBe(200);
    expect(averagePacking({ postage: 100 }, orders, map, groups)).toBe(0);
    expect(averagePacking({ postage: 100 }, [], map, groups)).toBeUndefined();
  });
});
