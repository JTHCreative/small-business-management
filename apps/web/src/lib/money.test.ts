import { describe, expect, it } from "vitest";
import { moneyInput, parseCount, parseMoney } from "./money";

describe("parseMoney", () => {
  it("reads plain amounts as cents without float error", () => {
    expect(parseMoney("12")).toBe(1200);
    expect(parseMoney("12.5")).toBe(1250);
    expect(parseMoney(" $1,234.56 ")).toBe(123456);
    expect(parseMoney("0.07")).toBe(7);
    expect(parseMoney("19.99")).toBe(1999);
    expect(parseMoney("1.10")).toBe(110);
    expect(parseMoney("0")).toBe(0);
  });
  it("rejects anything ambiguous", () => {
    for (const bad of ["", " ", "abc", "-5", "1.234", "1.2.3", "12.", ".5", "1e3", "12,5", "1,23", "1,2345", ",500", "NaN", "Infinity"]) {
      expect(parseMoney(bad), bad).toBeNull();
    }
  });
  it("round-trips with moneyInput", () => {
    for (const n of [0, 7, 110, 1999, 123456]) expect(parseMoney(moneyInput(n))).toBe(n);
    expect(moneyInput(undefined)).toBe("");
  });
});

describe("parseCount", () => {
  it("accepts whole numbers only", () => {
    expect(parseCount("12")).toBe(12);
    expect(parseCount(" 0 ")).toBe(0);
    for (const bad of ["", "1.5", "-1", "1e2", "ten"]) expect(parseCount(bad), bad).toBeNull();
    expect(parseCount("-3", { allowNegative: true })).toBe(-3);
  });
});
