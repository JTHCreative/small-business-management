import { describe, expect, it } from "vitest";
import { fitCount, move, orderNav } from "./nav";

const items = ["/", "/orders", "/inventory", "/money", "/events"].map((path) => ({ path }));
const paths = (l: { path: string }[]) => l.map((n) => n.path);

describe("menu order", () => {
  it("keeps the usual order when the person has none", () => {
    expect(paths(orderNav(items, undefined))).toEqual(["/", "/orders", "/inventory", "/money", "/events"]);
    expect(paths(orderNav(items, []))).toEqual(["/", "/orders", "/inventory", "/money", "/events"]);
  });
  it("puts named pages first, in the person's order, and the rest after", () => {
    expect(paths(orderNav(items, ["/money", "/events"]))).toEqual(["/money", "/events", "/", "/orders", "/inventory"]);
  });
  it("ignores pages that no longer exist or that this role can't see", () => {
    expect(paths(orderNav(items, ["/gone", "/events", "/"]))).toEqual(["/events", "/", "/orders", "/inventory", "/money"]);
  });
  it("moves an item up or down and refuses moves off the ends", () => {
    expect(move(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(move(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(move(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(move(["a", "b", "c"], 2, 3)).toEqual(["a", "b", "c"]);
  });
});

describe("fitting the menu", () => {
  it("shows every link, with no More button, when they all fit", () => {
    expect(fitCount([50, 50, 50], 158, 4, 60)).toBe(3);
  });
  it("keeps room for More once one link spills over", () => {
    // 3 links need 158; with 157 the last spills, and More (60) must fit beside what stays.
    expect(fitCount([50, 50, 50], 157, 4, 60)).toBe(1);
    expect(fitCount([50, 50, 50, 50], 170, 4, 60)).toBe(2);
  });
  it("can fit nothing but More", () => {
    expect(fitCount([80, 80], 70, 4, 60)).toBe(0);
  });
});
