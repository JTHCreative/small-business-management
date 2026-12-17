/** The matching rules for "the same sale recorded twice", on their own. */
import { describe, expect, it } from "vitest";
import { decide, mainOf, matchKind, STRONG_WINDOW_MS, type OrderLite } from "../src/connectors/duplicates";

const T = Date.UTC(2026, 11, 11, 18, 0);
const o = (id: string, source: string, extra: Partial<OrderLite> = {}): OrderLite =>
  ({ id, source, status: "completed", total: 1500, placedAt: T, items: ["v-board×1"], ...extra });

describe("matching", () => {
  it("strong: same amount, minutes apart, same items, different platforms", () => {
    expect(matchKind(o("sq", "square"), o("et", "etsy", { placedAt: T + 5 * 60_000 }))).toBe("strong");
  });
  it("strong without matching items only when one is an in-person copy", () => {
    const etsy = o("et", "etsy", { items: ["australian shepherd enamel pin×1"], placedAt: T + 60_000 });
    expect(matchKind(o("sq", "square"), etsy)).toBe("weak");
    expect(matchKind(o("sq", "square"), { ...etsy, inPerson: true })).toBe("strong");
  });
  it("weak: same amount within a day and a half; nothing beyond", () => {
    expect(matchKind(o("sq", "square"), o("et", "etsy", { placedAt: T + STRONG_WINDOW_MS + 1 }))).toBe("weak");
    expect(matchKind(o("sq", "square"), o("et", "etsy", { placedAt: T + 37 * 3600_000 }))).toBeNull();
  });
  it("never pairs: same platform, different amounts, zero totals, cancelled, already merged, or dismissed", () => {
    expect(matchKind(o("a", "square"), o("b", "square"))).toBeNull();
    expect(matchKind(o("a", "square"), o("b", "etsy", { total: 1600 }))).toBeNull();
    expect(matchKind(o("a", "square", { total: 0 }), o("b", "etsy", { total: 0 }))).toBeNull();
    expect(matchKind(o("a", "square"), o("b", "etsy", { status: "cancelled" }))).toBeNull();
    expect(matchKind(o("a", "square"), o("b", "etsy", { mergedInto: "x" }))).toBeNull();
    expect(matchKind(o("a", "square"), o("b", "etsy", { notDuplicateOf: ["a"] }))).toBeNull();
  });
  it("the platform the sale happened on counts: Square over Etsy over hand-entered", () => {
    expect(mainOf(o("e", "etsy"), o("s", "square"))[0].id).toBe("s");
    expect(mainOf(o("m", "manual"), o("e", "etsy"))[0].id).toBe("e");
  });
  it("merges only a one-and-only strong match; two candidates become a suggestion", () => {
    const etsy = o("et", "etsy", { inPerson: true, placedAt: T + 60_000 });
    expect(decide([etsy], [o("sq1", "square")])).toEqual([{ kind: "strong", main: "sq1", copy: "et" }]);
    const twoTwins = decide([etsy], [o("sq1", "square"), o("sq2", "square", { placedAt: T + 2 * 60_000 })]);
    expect(twoTwins).toHaveLength(1);
    expect(twoTwins[0].kind).toBe("weak");
  });
});
