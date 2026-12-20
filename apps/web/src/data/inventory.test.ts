import { describe, expect, it } from "vitest";
import { groupCounts, selectionState } from "./inventory";

const p = (groupId: string | undefined, status: "active" | "draft" | "archived" = "active") => ({ groupId, status });

describe("groupCounts", () => {
  it("counts products per group and those in none", () => {
    const { byGroup, ungrouped } = groupCounts([p("pins"), p("pins"), p("boards"), p(undefined), p("")], ["pins", "boards", "stickers"]);
    expect(Object.fromEntries(byGroup)).toEqual({ pins: 2, boards: 1, stickers: 0 });
    expect(ungrouped).toBe(2);
  });
  it("leaves archived products out of every count", () => {
    const { byGroup, ungrouped } = groupCounts([p("pins"), p("pins", "archived"), p(undefined, "archived")], ["pins"]);
    expect(byGroup.get("pins")).toBe(1);
    expect(ungrouped).toBe(0);
  });
  it("treats a product whose group was deleted as ungrouped", () => {
    expect(groupCounts([p("gone")], ["pins"]).ungrouped).toBe(1);
  });
  it("still counts drafts", () => {
    expect(groupCounts([p("pins", "draft")], ["pins"]).byGroup.get("pins")).toBe(1);
  });
});

describe("selectionState", () => {
  it("is none, some or all of the products shown", () => {
    expect(selectionState(["a", "b"], new Set())).toBe("none");
    expect(selectionState(["a", "b"], new Set(["a"]))).toBe("some");
    expect(selectionState(["a", "b"], new Set(["a", "b"]))).toBe("all");
  });
  it("ignores ticks on products that are not shown, and counts a product once however many rows it has", () => {
    expect(selectionState(["a", "a", "b"], new Set(["z"]))).toBe("none");
    expect(selectionState(["a", "a", "b"], new Set(["a", "b", "z"]))).toBe("all");
  });
  it("is none when nothing is shown", () => {
    expect(selectionState([], new Set(["a"]))).toBe("none");
  });
});
