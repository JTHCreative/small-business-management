import { describe, expect, it } from "vitest";
import { placesOf, selectionState, tagIdsOf, type CatalogRow } from "./inventory";

const p = (tagIds: string[] | undefined, status: "active" | "draft" | "archived" = "active", groupId?: string) => ({ tagIds, groupId, status });
describe("tagIdsOf", () => {
  it("reads a product filed under a group before tags as wearing that one tag", () => {
    expect(tagIdsOf({ groupId: "pins" })).toEqual(["pins"]);
    expect(tagIdsOf({ tagIds: ["a", "b"], groupId: "pins" })).toEqual(["a", "b"]);
  });
});

describe("placesOf", () => {
  const known = new Set(["studio", "garage", "square"]);
  const row = (chosen: string | undefined, ...levels: [string, number, ("manual" | "square")?][]) => ({
    variant: { locationId: chosen },
    levels: levels.map(([locationId, quantity, source = "manual"]) => ({ id: `v_${locationId}`, variantId: "v", locationId, quantity, source })) as CatalogRow["levels"],
  });
  it("follows the stock when no place was chosen, the most first", () => {
    expect(placesOf(row(undefined, ["studio", 2], ["garage", 5]), known)).toEqual(["garage", "studio"]);
    expect(placesOf(row(undefined, ["studio", 0], ["garage", 5]), known)).toEqual(["garage"]);
    expect(placesOf(row(undefined, ["studio", 0]), known)).toEqual(["studio"]);
    expect(placesOf(row(undefined), known)).toEqual([]);
  });
  it("puts the chosen place first, and still shows hand-counted stock elsewhere", () => {
    expect(placesOf(row("garage", ["studio", 9]), known)).toEqual(["garage", "studio"]);
  });
  it("does not add Square's own location once a place is chosen", () => {
    expect(placesOf(row("garage", ["square", 9, "square"]), known)).toEqual(["garage"]);
    expect(placesOf(row(undefined, ["square", 9, "square"]), known)).toEqual(["square"]);
  });
  it("ignores places that were deleted", () => {
    expect(placesOf(row("gone", ["gone", 3], ["studio", 1]), known)).toEqual(["studio"]);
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
