import { describe, expect, it } from "vitest";
import { groupCounts } from "./inventory";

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
