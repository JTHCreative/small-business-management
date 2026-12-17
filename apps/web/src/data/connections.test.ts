import { describe, expect, it } from "vitest";
import { connectionFailure, returnMessage } from "./connections";
import { summary } from "../connections/ConnectionsPage";

describe("Square return trip", () => {
  it("explains each result in words", () => {
    expect(returnMessage(null)).toBeNull();
    expect(returnMessage("connected")).toMatchObject({ ok: true });
    expect(returnMessage("declined")?.text).toMatch(/declined/);
    expect(returnMessage("in-use")?.text).toMatch(/another business/);
    expect(returnMessage("something-else")).toMatchObject({ ok: false });
  });
  it("shows the server's own messages without the status in brackets", () => {
    expect(connectionFailure({ code: "functions/permission-denied", message: "Only an owner can do this. [403]" })).toBe("Only an owner can do this.");
    expect(connectionFailure({ code: "functions/internal", message: "stack trace" })).toBe("That didn't go through. Try again.");
  });
});

describe("sync summary", () => {
  it("counts in words, singular and plural", () => {
    expect(summary({ products: 2, customers: 1, orders: 0 })).toBe("2 products, 1 client");
    expect(summary({})).toBe("nothing new");
  });
});
