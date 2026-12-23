import { describe, expect, it } from "vitest";
import { selectionState, tagCounts, tagIdsOf } from "./inventory";

const p = (tagIds: string[] | undefined, status: "active" | "draft" | "archived" = "active", groupId?: string) => ({ tagIds, groupId, status });

describe("tagCounts", () => {
  it("counts a product under each of its tags, and those with none", () => {
    const { byTag, untagged } = tagCounts([p(["pins"]), p(["pins", "dogs"]), p(["boards"]), p(undefined), p([])], ["pins", "boards", "dogs", "stickers"]);
    expect(Object.fromEntries(byTag)).toEqual({ pins: 2, boards: 1, dogs: 1, stickers: 0 });
    expect(untagged).toBe(2);
  });
  it("leaves archived products out of every count", () => {
    const { byTag, untagged } = tagCounts([p(["pins"]), p(["pins"], "archived"), p(undefined, "archived")], ["pins"]);
    expect(byTag.get("pins")).toBe(1);
    expect(untagged).toBe(0);
  });
  it("treats a product whose only tag was deleted as untagged", () => {
    expect(tagCounts([p(["gone"])], ["pins"]).untagged).toBe(1);
  });
  it("reads a product filed under a group before tags as wearing that one tag", () => {
    expect(tagIdsOf({ groupId: "pins" })).toEqual(["pins"]);
    expect(tagIdsOf({ tagIds: ["a", "b"], groupId: "pins" })).toEqual(["a", "b"]);
    expect(tagCounts([p(undefined, "active", "pins")], ["pins"]).byTag.get("pins")).toBe(1);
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
