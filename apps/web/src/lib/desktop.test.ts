import { describe, expect, it } from "vitest";
import { desktopCallbackUrl, isExternalLink, readDesktopRequest } from "./desktop";

const HERE = "https://small-business-manager-e879e.web.app/orders";
const STATE = "0123456789abcdef0123456789abcdef0123456789abcdef";

describe("isExternalLink", () => {
  it("keeps the app's own pages in the window", () => {
    expect(isExternalLink("/inventory", HERE)).toBe(false);
    expect(isExternalLink("https://small-business-manager-e879e.web.app/money", HERE)).toBe(false);
  });
  it("sends other sites, email and phone links out", () => {
    expect(isExternalLink("https://firebasestorage.googleapis.com/v0/b/x/o/a.pdf", HERE)).toBe(true);
    expect(isExternalLink("mailto:someone@example.com", HERE)).toBe(true);
    expect(isExternalLink("tel:+15555550100", HERE)).toBe(true);
  });
  it("leaves other schemes alone", () => {
    expect(isExternalLink("javascript:alert(1)", HERE)).toBe(false);
    expect(isExternalLink("blob:https://small-business-manager-e879e.web.app/x", HERE)).toBe(false);
  });
});

describe("readDesktopRequest", () => {
  it("reads a well-formed request", () => {
    expect(readDesktopRequest(`?port=51234&state=${STATE}`)).toEqual({ port: 51234, state: STATE });
  });
  it("rejects bad ports and states", () => {
    expect(readDesktopRequest(`?port=80&state=${STATE}`)).toBeNull();
    expect(readDesktopRequest(`?port=99999&state=${STATE}`)).toBeNull();
    expect(readDesktopRequest(`?port=5000@evil.example&state=${STATE}`)).toBeNull();
    expect(readDesktopRequest("?port=51234&state=short")).toBeNull();
    expect(readDesktopRequest("")).toBeNull();
  });
});

describe("desktopCallbackUrl", () => {
  const request = { port: 51234, state: STATE };
  it("only ever points at this computer", () => {
    const url = new URL(desktopCallbackUrl(request, { idToken: "a.b.c", accessToken: "ya29+x" }));
    expect(url.origin).toBe("http://127.0.0.1:51234");
    expect(url.pathname).toBe("/callback");
    expect(url.searchParams.get("state")).toBe(STATE);
    expect(url.searchParams.get("id_token")).toBe("a.b.c");
    expect(url.searchParams.get("access_token")).toBe("ya29+x");
  });
  it("passes on a cancel", () => {
    const url = new URL(desktopCallbackUrl(request, { error: "cancelled" }));
    expect(url.searchParams.get("error")).toBe("cancelled");
    expect(url.searchParams.has("id_token")).toBe(false);
  });
});
