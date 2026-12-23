// Uses the real app on an Android emulator, in two parts:
//   node tests/on-phone.mjs local   the debug build, showing this branch's web app with sample data
//   node tests/on-phone.mjs live    the release build, showing the live site (sign-in screen only)
// .github/workflows/android-app.yml starts the emulator and everything the app needs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { _android } from "playwright-core";

const APP = "com.jthcreative.outpost";
const adb = (...args) => execFileSync("adb", args, { maxBuffer: 64 * 1024 * 1024 });
const sh = (command) => adb("shell", command).toString();
const back = () => sh("input keyevent KEYCODE_BACK");
const launch = () => sh(`am start -W -n ${APP}/.MainActivity`);

mkdirSync("shots", { recursive: true });
const shot = (name) => writeFileSync(`shots/${name}.png`, adb("exec-out", "screencap", "-p"));

async function until(what, check, seconds = 30) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await check();
    if (found) { console.log(`ok   ${what}`); return found; }
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
    await sleep(500);
  }
}
/** The app or system screen in front. */
const front = () => sh("dumpsys activity activities").match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]\s*(.*)/)?.[1] ?? "";
/** Everything on the screen, as Android describes it to screen readers. */
function screen() {
  try { sh("uiautomator dump /sdcard/ui.xml"); return sh("cat /sdcard/ui.xml"); } catch { return ""; }
}
function tap(text) {
  const node = screen().match(new RegExp(`<node[^>]*text="${text}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, "i"));
  if (!node) return false;
  const [l, t, r, b] = node.slice(1).map(Number);
  sh(`input tap ${(l + r) / 2} ${(t + b) / 2}`);
  return true;
}

/** Where Android's own bars are, in screen pixels. */
function bars() {
  const dump = sh("dumpsys window");
  const frame = (type) => dump.match(new RegExp(`type=${type}[^\\n]*?frame=\\[\\d+,(\\d+)\\]\\[\\d+,(\\d+)\\]`))?.slice(1).map(Number);
  const found = { status: frame("statusBars"), navigation: frame("navigationBars") };
  assert.ok(found.status && found.navigation, `Couldn't find the system bars: ${JSON.stringify(found)}`);
  return { statusBottom: found.status[1], navigationTop: found.navigation[0] };
}
/** True when the clock and battery icons are dark, for a light page. */
const darkIcons = () => {
  const ours = sh("dumpsys window windows").split(/\n\s*Window #\d+/).find((w) => w.includes(`${APP}/${APP}.MainActivity`)) ?? "";
  return ours.includes("LIGHT_STATUS_BARS");
};
/** The page's own top and bottom bars must stay clear of Android's. */
async function clearOfSystemBars(page) {
  const web = screen().match(/class="android\.webkit\.WebView"[^>]*bounds="\[\d+,(\d+)\]/);
  const top = Number(web?.[1] ?? 0);
  const at = await page.evaluate(() => ({
    dpr: devicePixelRatio,
    top: document.querySelector(".topnav-pill").getBoundingClientRect().top,
    bottom: document.querySelector(".tabbar").getBoundingClientRect().bottom,
    sideways: document.documentElement.scrollWidth - innerWidth,
  }));
  const { statusBottom, navigationTop } = bars();
  const seen = { menuTop: Math.round(top + at.top * at.dpr), statusBottom, tabsBottom: Math.round(top + at.bottom * at.dpr), navigationTop, sideways: at.sideways };
  assert.ok(seen.menuTop >= statusBottom && seen.tabsBottom <= navigationTop && at.sideways <= 0, `Overlap: ${JSON.stringify(seen)}`);
  console.log(`ok   clear of the system bars ${JSON.stringify(seen)}`);
}

async function local() {
  launch();
  const [device] = await _android.devices();
  const page = await (await device.webView({ pkg: APP })).page();
  page.setDefaultTimeout(30_000);
  await page.getByText("Welcome back").waitFor();
  console.log("ok   sign-in screen");
  assert.equal(await page.evaluate(() => "androidBridge" in window && typeof window.outpostBack), "function");
  await sleep(1500);
  shot("1-sign-in");

  // No Google account on the emulator, so only the hand-over to the phone can be checked.
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const answer = await until("the phone answers the Google button", async () =>
    (!front().includes(APP) && front()) || (await page.getByRole("alert").count() && (await page.getByRole("alert").innerText())), 45);
  console.log(`     it answered: ${answer}`);
  shot("2-google");
  // Google's "add an account" screens take more than one press.
  await until("back from Google", async () => {
    if (front().includes(APP)) return true;
    back();
    await sleep(1500);
    return front().includes(APP);
  }, 60);

  await page.reload();
  await page.getByRole("button", { name: "Owner", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator(".tabbar").waitFor();
  await sleep(2500);
  shot("3-home");
  console.log("ok   signed in with email");
  await clearOfSystemBars(page);

  const here = () => page.evaluate(() => location.pathname);
  await page.locator(".tabbar button").click();
  await page.locator(".sheet").waitFor();
  shot("4-more");
  back();
  await page.locator(".sheet").waitFor({ state: "detached" });
  assert.equal(await here(), "/");
  console.log("ok   back closes the More sheet and stays on the page");

  await page.locator(".tabbar a[href='/orders']").click();
  await until("Orders opens", async () => (await here()) === "/orders");
  await sleep(1500);
  shot("5-orders");
  back();
  await until("back returns to Home", async () => (await here()) === "/");
  back();
  await until("back on Home leaves the app", () => !front().includes(APP));
  launch();
  await until("the app comes back as it was", async () => front().includes(APP) && (await page.locator(".tabbar").isVisible()));

  await page.evaluate(() => { history.pushState(null, "", "/money"); dispatchEvent(new PopStateEvent("popstate")); });
  await page.getByRole("button", { name: /export/i }).click();
  await until("the save screen opens", () => front().includes("documentsui"));
  await until("Save is tapped", () => tap("Save"));
  await until("the app is back", () => front().includes(APP));
  const csv = await until("the file is on the phone", () => sh("cat /sdcard/Download/money-*.csv /sdcard/Documents/money-*.csv 2>/dev/null || true"));
  console.log(`     first line: ${csv.split("\n")[0]}`);
  assert.match(csv, /,/);
  shot("6-money");

  await until("dark icons on the light theme", darkIcons);
  await page.getByRole("button", { name: /switch to dark mode/i }).click();
  await until("light icons on the dark theme", () => !darkIcons());
  shot("7-dark");

  await page.evaluate(() => { const a = document.createElement("a"); a.href = "https://example.com/"; a.target = "_blank"; document.body.append(a); a.click(); });
  await until("another site's link opens outside the app", () => !front().includes(APP));
  assert.ok(!page.url().includes("example.com"));
  shot("8-outside-link");
  await device.close();
}

async function live() {
  launch();
  await until("the live site's sign-in screen", () => /welcome back/i.test(screen()), 60);
  shot("live-1-sign-in");
  // Start with nothing saved, or the phone may open its own recent copy of the page.
  sh(`pm clear ${APP}`);
  sh("cmd connectivity airplane-mode enable");
  await until("the phone is offline", () => /Active default network: none/.test(sh("dumpsys connectivity")));
  launch();
  await until("the offline page", () => /reach outpost/i.test(screen()), 60);
  shot("live-2-offline");
  sh("cmd connectivity airplane-mode disable");
  await until("it reopens by itself once online", () => /welcome back/i.test(screen()), 90);
  shot("live-3-back-online");
}

try {
  await { local, live }[process.argv[2]]();
  console.log("All good");
  process.exit(0);
} catch (e) {
  console.error(e);
  shot(`failed-${process.argv[2]}`);
  console.error(`In front: ${front()}`);
  console.error(`On screen: ${[...screen().matchAll(/(?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]).join(" | ") || "nothing readable"}`);
  console.error(sh("logcat -d -t 400 *:W | grep -iE 'capacitor|outpost|AndroidRuntime|chromium' | tail -60 || true"));
  process.exit(1);
}
