import { describe, expect, it } from "vitest";
import { friendlyGoogle } from "./SignIn";

const err = (code: string) => ({ code });

describe("friendlyGoogle", () => {
  it("says nothing when the person closed Google's window", () => {
    expect(friendlyGoogle(err("auth/popup-closed-by-user"))).toBeNull();
    expect(friendlyGoogle(err("auth/cancelled-popup-request"))).toBeNull();
  });
  it("explains the problems a person can fix or report", () => {
    expect(friendlyGoogle(err("auth/popup-blocked"))).toMatch(/pop-ups/);
    expect(friendlyGoogle(err("auth/operation-not-allowed"))).toMatch(/isn't switched on/);
    expect(friendlyGoogle(err("auth/account-exists-with-different-credential"))).toMatch(/password/);
  });
  it("falls back to a general message", () => {
    expect(friendlyGoogle(err("auth/internal-error"))).toBe("Google sign-in failed. Please try again.");
    expect(friendlyGoogle(new Error("x"))).toBe("Google sign-in failed. Please try again.");
  });
});
