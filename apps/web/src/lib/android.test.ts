import { afterEach, describe, expect, it, vi } from "vitest";
import { closeTopmost, isAndroidApp, signInErrorCode } from "./android";

/** A page with only these selectors open, recording what gets closed. */
function page(open: string[]) {
  const closed: string[] = [];
  const el = (name: string) => ({ dispatchEvent: () => closed.push(`escape ${name}`), close: () => closed.push(`close ${name}`) });
  vi.stubGlobal("KeyboardEvent", class {});
  vi.stubGlobal("document", {
    querySelectorAll: (selector: string) => open.filter((name) => selector.split(", ").includes(name)).map(el),
  });
  return closed;
}
afterEach(() => vi.unstubAllGlobals());

describe("closeTopmost", () => {
  it("leaves the page alone when nothing is open", () => {
    const closed = page([]);
    expect(closeTopmost()).toBe(false);
    expect(closed).toEqual([]);
  });
  it("closes a menu before the dialog it is in", () => {
    const closed = page(["dialog[open]", ".pill-select-list"]);
    expect(closeTopmost()).toBe(true);
    expect(closed).toEqual(["escape .pill-select-list"]);
  });
  it("closes a dialog before the chat behind it", () => {
    const closed = page([".assistant-panel", "dialog[open]"]);
    expect(closeTopmost()).toBe(true);
    expect(closed).toEqual(["close dialog[open]"]);
  });
  it("closes the phone's More sheet", () => {
    const closed = page([".sheet"]);
    expect(closeTopmost()).toBe(true);
    expect(closed).toEqual(["escape .sheet"]);
  });
});

describe("in an ordinary browser", () => {
  it("is not the Android app", () => expect(isAndroidApp).toBe(false));
});

describe("signInErrorCode", () => {
  it("stays quiet when the person backed out, and speaks up otherwise", () => {
    expect(signInErrorCode("cancelled")).toBe("auth/user-cancelled");
    expect(signInErrorCode("failed")).toBe("auth/android-sign-in-failed");
    expect(signInErrorCode(undefined)).toBe("auth/android-sign-in-failed");
  });
});
