import { describe, expect, it } from "vitest";
import { dateBounds, dateLabel, isBadRange, isDateActive, matchesDate, matchesTags } from "./filters";

describe("date filter", () => {
  it("by month: asks for the whole span, then keeps only the chosen months", () => {
    const f = { kind: "months" as const, months: ["2026-03", "2026-01"] };
    const { from, to } = dateBounds(f);
    expect(from).toEqual(new Date(2026, 0, 1));
    expect(to).toEqual(new Date(2026, 3, 1, 0, 0, 0, -1));
    expect(matchesDate(f, new Date(2026, 0, 31, 23, 59))).toBe(true);
    expect(matchesDate(f, new Date(2026, 1, 14))).toBe(false);
    expect(matchesDate(f, new Date(2026, 2, 1))).toBe(true);
    expect(matchesDate(f, new Date(2026, 3, 1))).toBe(false);
  });

  it("by range: whole days, both ends included", () => {
    const f = { kind: "range" as const, from: "2026-03-09", to: "2026-03-10" };
    expect(matchesDate(f, new Date(2026, 2, 9, 0, 0))).toBe(true);
    expect(matchesDate(f, new Date(2026, 2, 10, 23, 59, 59))).toBe(true);
    expect(matchesDate(f, new Date(2026, 2, 11, 0, 0))).toBe(false);
    expect(matchesDate(f, new Date(2026, 2, 8, 23, 59))).toBe(false);
  });

  it("an open-ended range, and a backwards one that is ignored", () => {
    expect(matchesDate({ kind: "range", from: "2026-03-09", to: "" }, new Date(2030, 0, 1))).toBe(true);
    const backwards = { kind: "range" as const, from: "2026-04-01", to: "2026-03-01" };
    expect(isBadRange(backwards)).toBe(true);
    expect(isDateActive(backwards)).toBe(false);
    expect(dateBounds(backwards)).toEqual({});
  });

  it("labels", () => {
    expect(dateLabel({ kind: "any" })).toBe("Any date");
    expect(dateLabel({ kind: "months", months: [] })).toBe("Any date");
    expect(dateLabel({ kind: "months", months: ["2026-03"] })).toBe("Mar 2026");
    expect(dateLabel({ kind: "months", months: ["2026-05", "2026-03", "2026-04"] })).toBe("Mar–May 2026");
    expect(dateLabel({ kind: "months", months: ["2026-01", "2026-03"] })).toBe("Jan, Mar 2026");
    expect(dateLabel({ kind: "months", months: ["2025-12", "2026-01"] })).toBe("2 months");
    expect(dateLabel({ kind: "range", from: "2026-03-01", to: "2026-04-09" })).toBe("1 Mar – 9 Apr 2026");
    expect(dateLabel({ kind: "range", from: "2026-03-01", to: "" })).toBe("From 1 Mar 2026");
  });
});

describe("tag filter", () => {
  it("any of the chosen tags, or all of them", () => {
    expect(matchesTags({ tags: [], match: "any" }, undefined)).toBe(true);
    expect(matchesTags({ tags: ["gift", "rush"], match: "any" }, ["rush"])).toBe(true);
    expect(matchesTags({ tags: ["gift", "rush"], match: "all" }, ["rush"])).toBe(false);
    expect(matchesTags({ tags: ["gift", "rush"], match: "all" }, ["rush", "gift", "local"])).toBe(true);
    expect(matchesTags({ tags: ["gift"], match: "any" }, undefined)).toBe(false);
  });
});
