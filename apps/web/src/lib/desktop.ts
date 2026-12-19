/**
 * The Windows program (apps/desktop) shows this same app in its window. These
 * helpers let the app ask the program for the two things a page can't do from
 * inside it: Google sign-in through the person's own browser, and opening
 * outside links in that browser. In an ordinary browser none of this runs.
 */

/** True inside the Windows program. */
export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(command, args);
}

export type GoogleTokens = { idToken: string; accessToken: string | null };

/** Opens the browser sign-in page and waits for it to hand back Google's tokens. */
export function desktopGoogleSignIn(): Promise<GoogleTokens> {
  return invoke<GoogleTokens>("google_sign_in").catch((e: unknown) => {
    const reason = String(e);
    // Shaped like Firebase's own errors so the sign-in screen's messages apply.
    const code = /cancel/.test(reason) || /timeout/.test(reason) ? "auth/user-cancelled" : "auth/desktop-sign-in-failed";
    throw Object.assign(new Error(reason), { code });
  });
}

export function openExternal(url: string): Promise<void> {
  return invoke("open_external", { url });
}

/** A link that should leave the program for the browser (or mail or phone app). */
export function isExternalLink(href: string, here: string): boolean {
  let url: URL;
  try { url = new URL(href, here); } catch { return false; }
  if (url.protocol === "mailto:" || url.protocol === "tel:") return true;
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  return url.origin !== new URL(here).origin;
}

/** In the program, links to other sites open in the browser instead of replacing the app. */
export function routeExternalLinks(): void {
  if (!isDesktop) return;
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!link || !isExternalLink(link.href, location.href)) return;
    event.preventDefault();
    void openExternal(link.href);
  }, true);
}

/** What the browser sign-in page was opened with. Null if the address is malformed. */
export function readDesktopRequest(search: string): { port: number; state: string } | null {
  const params = new URLSearchParams(search);
  const port = params.get("port") ?? "";
  const state = params.get("state") ?? "";
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) return null;
  if (!/^[0-9a-f]{32,128}$/.test(state)) return null;
  return { port: Number(port), state };
}

/** Where the browser goes to hand the result back to the program, which is listening on this computer only. */
export function desktopCallbackUrl(
  request: { port: number; state: string },
  result: { idToken: string; accessToken?: string | null } | { error: string },
): string {
  const params = new URLSearchParams({ state: request.state });
  if ("error" in result) params.set("error", result.error);
  else {
    params.set("id_token", result.idToken);
    if (result.accessToken) params.set("access_token", result.accessToken);
  }
  return `http://127.0.0.1:${request.port}/callback?${params}`;
}
