import { describe, expect, it } from "vitest";
import { dashboard } from "@sbm/schema";
import { addWidget, buildLayouts, COLS, normalize, removeWidget, toSaved, type SizeLookup } from "./layout";

const SIZES: Record<string, { w: number; h: number; minW?: number; minH?: number }> = {
  a: { w: 4, h: 3, minW: 3, minH: 2 }, b: { w: 4, h: 3 }, c: { w: 8, h: 4 }, d: { w: 6, h: 3 },
};
const sizeOf: SizeLookup = (id) => SIZES[id];
const ids = (l: { widgetId: string }[]) => l.map((p) => p.widgetId);

describe("buildLayouts", () => {
  it("wraps rows and never exceeds the column count", () => {
    const l = buildLayouts(["a", "b", "c", "d"], sizeOf);
    expect(l.lg).toEqual([
      { widgetId: "a", x: 0, y: 0, w: 4, h: 3 }, { widgetId: "b", x: 4, y: 0, w: 4, h: 3 },
      { widgetId: "c", x: 0, y: 3, w: 8, h: 4 }, { widgetId: "d", x: 0, y: 7, w: 6, h: 3 },
    ]);
    for (const bp of ["lg", "md", "sm"] as const) for (const p of l[bp]) expect(p.x + p.w).toBeLessThanOrEqual(COLS[bp]);
    expect(l.sm.map((p) => p.y)).toEqual([0, 3, 6, 10]);
  });
  it("skips unknown widgets", () => {
    expect(ids(buildLayouts(["a", "ghost"], sizeOf).lg)).toEqual(["a"]);
  });
});

describe("normalize", () => {
  it("falls back to the default when nothing usable was saved", () => {
    for (const bad of [undefined, null, "x", {}, { lg: "nope" }]) {
      expect(ids(normalize(bad, sizeOf, ["a", "b"]).lg)).toEqual(["a", "b"]);
    }
  });
  it("keeps an intentionally empty dashboard empty", () => {
    expect(normalize({ lg: [], md: [], sm: [] }, sizeOf, ["a"]).lg).toEqual([]);
  });
  it("drops unknown and duplicate widgets and clamps to the grid", () => {
    const l = normalize({ lg: [
      { widgetId: "a", x: 11, y: 0, w: 1, h: 1 }, { widgetId: "ghost", x: 0, y: 0, w: 2, h: 2 },
      { widgetId: "a", x: 0, y: 5, w: 4, h: 3 }, { widgetId: "b", x: -3, y: 2.6, w: 99, h: "tall" },
    ] }, sizeOf, []);
    expect(l.lg).toEqual([{ widgetId: "a", x: 9, y: 0, w: 3, h: 2 }, { widgetId: "b", x: 0, y: 3, w: 12, h: 3 }]);
  });
  it("gives every size the same widgets", () => {
    const l = normalize({ lg: [{ widgetId: "a", x: 0, y: 0, w: 4, h: 3 }, { widgetId: "c", x: 4, y: 0, w: 8, h: 4 }],
      sm: [{ widgetId: "a", x: 0, y: 0, w: 1, h: 3 }, { widgetId: "d", x: 0, y: 3, w: 1, h: 3 }] }, sizeOf, []);
    expect(ids(l.lg)).toEqual(["a", "c"]);
    expect(ids(l.md)).toEqual(["a", "c"]);
    expect(l.sm).toEqual([{ widgetId: "a", x: 0, y: 0, w: 1, h: 3 }, { widgetId: "c", x: 0, y: 3, w: 1, h: 4 }]);
  });
});

describe("add and remove", () => {
  const base = buildLayouts(["a", "b"], sizeOf);
  it("adds below everything at every size, once", () => {
    const l = addWidget(base, "c", sizeOf);
    expect(l.lg.at(-1)).toEqual({ widgetId: "c", x: 0, y: 3, w: 8, h: 4 });
    expect(l.sm.at(-1)).toEqual({ widgetId: "c", x: 0, y: 6, w: 1, h: 4 });
    expect(addWidget(l, "c", sizeOf)).toBe(l);
    expect(addWidget(l, "ghost", sizeOf)).toBe(l);
  });
  it("removes from every size", () => {
    const l = removeWidget(base, "a");
    expect([ids(l.lg), ids(l.md), ids(l.sm)]).toEqual([["b"], ["b"], ["b"]]);
  });
});

describe("toSaved", () => {
  it("produces a document the shared schema accepts", () => {
    const dirty = { lg: [{ widgetId: "a", x: 1.4, y: 0, w: 4, h: 3, i: "a", moved: true } as never], md: [], sm: [] };
    const saved = toSaved(dirty);
    expect(saved.lg).toEqual([{ widgetId: "a", x: 1, y: 0, w: 4, h: 3 }]);
    expect(dashboard.safeParse({ layouts: saved, updatedAt: new Date() }).success).toBe(true);
  });
});
