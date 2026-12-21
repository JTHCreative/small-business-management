import { describe, expect, it } from "vitest";
import { tickWithRange } from "./tickRange";

const shown = ["a", "b", "c", "d", "e"];
const set = (...xs: string[]) => new Set(xs);

describe("tickWithRange", () => {
  it("ticks one row without shift", () => {
    expect(tickWithRange(set(), shown, "c", "a", false)).toEqual(set("c"));
  });
  it("shift-click ticks every row from the last one clicked, either direction", () => {
    expect(tickWithRange(set("b"), shown, "e", "b", true)).toEqual(set("b", "c", "d", "e"));
    expect(tickWithRange(set("d"), shown, "a", "d", true)).toEqual(set("a", "b", "c", "d"));
  });
  it("shift-click on a ticked row unticks the run", () => {
    expect(tickWithRange(set("a", "b", "c", "d"), shown, "b", "d", true)).toEqual(set("a"));
  });
  it("with no row clicked before (or it left the list), ticks just this one", () => {
    expect(tickWithRange(set(), shown, "c", null, true)).toEqual(set("c"));
    expect(tickWithRange(set(), shown, "c", "gone", true)).toEqual(set("c"));
  });
  it("leaves ticks outside the run alone", () => {
    expect(tickWithRange(set("a"), shown, "e", "c", true)).toEqual(set("a", "c", "d", "e"));
  });
});
