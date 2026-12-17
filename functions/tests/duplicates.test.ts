/** The matching rules for "the same sale recorded twice", on their own. */
import { describe, expect, it } from "vitest";
import { copyGap, decide, mainOf, matchKind, STRONG_WINDOW_MS, type OrderLite } from "../src/connectors/duplicates";

const T = Date.UTC(2026, 11, 11, 18, 0);
const o = (id: string, source: string, extra: Partial<OrderLite> = {}): OrderLite =>
  ({ id, source, status: "completed", total: 1500, placedAt: T, items: ["v-board×1"], ...extra });

describe("matching", () => {
  it("strong: same amount, minutes apart, same items, different platforms", () => {
    expect(matchKind(o("sq", "square"), o("et", "etsy", { placedAt: T + 5 * 60_000 }))).toBe("strong");
  });
  it("different item names alone are only a suggestion", () => {
    const etsy = o("et", "etsy", { items: ["australian shepherd enamel pin×1"], placedAt: T + 60_000 });
    expect(matchKind(o("sq", "square"), etsy)).toBe("weak");
  });
  it("an in-person copy pairs with a sale from up to 3 minutes before it (or 30 seconds after)", () => {
    const sq = o("sq", "square");
    const copy = (ms: number) => o("et", "etsy", { inPerson: true, items: ["other name×1"], placedAt: T + ms });
    expect(copyGap(copy(7_000), sq)).toBe(7_000);
    expect(copyGap(copy(-25_000), sq)).toBe(-25_000);
    expect(copyGap(copy(4 * 60_000), sq)).toBeNull();
    expect(copyGap(copy(-60_000), sq)).toBeNull();
    expect(copyGap(o("et", "etsy", { placedAt: T + 7_000 }), sq)).toBeNull(); // not marked in person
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
    const etsy = o("et", "etsy", { placedAt: T + 60_000 });
    expect(decide([etsy], [o("sq1", "square")])).toEqual([{ kind: "strong", main: "sq1", copy: "et" }]);
    const twoTwins = decide([etsy], [o("sq1", "square"), o("sq2", "square", { placedAt: T + 2 * 60_000 })]);
    expect(twoTwins).toHaveLength(1);
    expect(twoTwins[0].kind).toBe("weak");
  });
  it("the live case: Etsy's copy of a shipped website sale leaves out Square's shipping", () => {
    const sq = o("sq", "square", { total: 2012, shipping: 700 });
    const copy = o("et", "etsy", { total: 1312, inPerson: true, items: ["husky×1"], placedAt: T + 6_000 });
    expect(copyGap(copy, sq)).toBe(6_000);
    expect(decide([copy], [sq])).toEqual([{ kind: "strong", main: "sq", copy: "et" }]);
    expect(copyGap({ ...copy, total: 1300 }, sq)).toBeNull();
  });
  it("the live case: two $13.12 sales 35 seconds apart each get their own copy", () => {
    // Dec 11: Square sales at 21:47:24 and 21:47:58; Etsy's copies at 21:47:31 and 21:48:06.
    const t = Date.UTC(2026, 11, 11, 21, 47, 24);
    const sq = [o("sqA", "square", { total: 1312, placedAt: t }), o("sqB", "square", { total: 1312, placedAt: t + 34_000 })];
    const copies = [o("etA", "etsy", { total: 1312, inPerson: true, items: ["x×1"], placedAt: t + 7_000 }), o("etB", "etsy", { total: 1312, inPerson: true, items: ["x×1"], placedAt: t + 42_000 })];
    const d = decide(copies, sq);
    expect(d).toEqual(expect.arrayContaining([{ kind: "strong", main: "sqA", copy: "etA" }, { kind: "strong", main: "sqB", copy: "etB" }]));
    expect(d).toHaveLength(2);
  });
});
