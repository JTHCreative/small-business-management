/**
 * The Android app (apps/android) shows this same app in its window. These
 * helpers let the page ask the phone for what it can't do from inside: Google's
 * account picker, saving a file, and matching the status bar to the theme. In
 * an ordinary browser, and in the Windows program, none of this runs.
 */

/** True inside the Android app, which puts this on the live app's pages only. */
export const isAndroidApp = typeof window !== "undefined" && "androidBridge" in window;

/** Google's public id for this project's sign-in. Sent by the page, so it can change without a new app. */
const GOOGLE_CLIENT_ID = "723172961860-ag7l68athhnb7so8e0vjbc7gdiuo3ina.apps.googleusercontent.com";

type OutpostPlugin = {
  googleSignIn(options: { clientId: string }): Promise<{ idToken: string }>;
  saveFile(options: { name: string; type: string; text: string }): Promise<{ saved: boolean }>;
};

let plugin: Promise<{ outpost: OutpostPlugin }> | undefined;
/** Wrapped in an object: a Capacitor plugin answers to any name, "then" included, so it can't be a promise's result itself. */
function phone() {
  plugin ??= import("@capacitor/core").then((core) => ({ outpost: core.registerPlugin<OutpostPlugin>("Outpost") }));
  return plugin;
}

/** Shows the phone's Google account picker and returns Google's ID token. */
export async function androidGoogleSignIn(): Promise<string> {
  const { outpost } = await phone();
  try {
    return (await outpost.googleSignIn({ clientId: GOOGLE_CLIENT_ID })).idToken;
  } catch (e) {
    throw Object.assign(new Error((e as Error).message), { code: signInErrorCode((e as { code?: string }).code) });
  }
}

/** Shaped like Firebase's own errors so the sign-in screen's messages apply. */
export function signInErrorCode(code: string | undefined): string {
  return code === "cancelled" ? "auth/user-cancelled" : "auth/android-sign-in-failed";
}

/** Asks where to put the file, then saves it. The person may also back out, which is not an error. */
export async function androidSaveFile(name: string, type: string, text: string): Promise<void> {
  const { outpost } = await phone();
  await outpost.saveFile({ name, type, text });
}

/** Light or dark clock and battery icons, to be readable on the app's own theme. */
export async function matchStatusBar(theme: "light" | "dark"): Promise<void> {
  if (!isAndroidApp) return;
  const { SystemBars, SystemBarsStyle } = await import("@capacitor/core");
  await SystemBars.setStyle({ style: theme === "dark" ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
}

/** Things that open over the page and close on Escape, topmost first. */
const MENUS = ".pill-select-list, .popover, .status-menu-list, .info-tip.pinned";
const PANELS = ".sheet, .more-menu, .assistant-panel";

/** The phone's back button: closes what is open on top. False when there is nothing to close. */
export function closeTopmost(): boolean {
  const escape = (selector: string) => {
    const open = [...document.querySelectorAll(selector)].pop();
    open?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return !!open;
  };
  if (escape(MENUS)) return true;
  const dialog = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].pop();
  if (dialog) { dialog.close(); return true; }
  return escape(PANELS);
}

/** Lets the app's back button (MainActivity.java) ask the page first. */
export function answerBackButton(): void {
  if (isAndroidApp) Object.assign(window, { outpostBack: closeTopmost });
}
