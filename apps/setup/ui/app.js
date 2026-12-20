// Outpost setup screens. The work itself is in src-tauri/src (install,
// uninstall, open_outpost, finish); this file only moves between screens.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const win = window.__TAURI__.window.getCurrentWindow();
const $ = (id) => document.getElementById(id);

let info = null;
let lastError = "";
let lastAction = null;
let busy = false;

function show(id) {
  for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== id;
  $("version").hidden = id === "problem";
  const first = $(id).querySelector(".pill");
  if (first) first.focus();
}

function setProgress(pct, label) {
  $("fill").style.width = pct + "%";
  $("fill").parentElement.setAttribute("aria-valuenow", String(pct));
  $("pct").textContent = pct + "%";
  if (label) $("step").textContent = label;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(action) {
  lastAction = action;
  busy = true;
  $("close").disabled = true;
  const removing = action === "uninstall";
  $("working-title").textContent = removing ? "removing outpost." : "setting things up.";
  $("working-text").textContent = removing
    ? "this only takes a moment."
    : "this takes about a minute. you can keep working while we do.";
  setProgress(0, "getting ready");
  show("working");
  const started = Date.now();
  try {
    if (removing) await invoke("uninstall");
    else await invoke("install", {
      dir: $("dir").value.trim() || info.defaultDir,
      desktopShortcut: $("desktop").checked,
      startWithWindows: $("startup").checked,
    });
    // Let the bar be seen finishing, however quick the work was.
    await wait(Math.max(0, 1200 - (Date.now() - started)));
    show(removing ? "removed" : "done");
  } catch (e) {
    const f = typeof e === "object" && e ? e : { kind: "other", details: String(e), changed: false };
    lastError = f.details || String(e);
    $("problem-text").textContent = f.kind === "in-use"
      ? "outpost is still open, so we couldn’t replace it. close outpost, then try again."
      : "something got in the way. try again, or copy the details and send them to us.";
    $("problem-foot").hidden = !!f.changed;
    show("problem");
  } finally {
    busy = false;
    $("close").disabled = false;
  }
}

listen("progress", (event) => setProgress(event.payload.pct, event.payload.label));

$("min").onclick = () => win.minimize();
$("close").onclick = () => { if (!busy) invoke("finish"); };
$("install").onclick = () => run("install");
$("install2").onclick = () => run("install");
$("update-now").onclick = () => run("install");
$("show-options").onclick = () => show("options");
$("back").onclick = () => show("welcome");
$("not-now").onclick = () => invoke("finish");
$("keep").onclick = () => invoke("finish");
$("remove").onclick = () => run("uninstall");
$("close-done").onclick = () => invoke("finish");
$("close-removed").onclick = () => invoke("finish");
$("open").onclick = async () => { try { await invoke("open_outpost"); } finally { invoke("finish"); } };
$("retry").onclick = () => run(lastAction || "install");
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(lastError); $("copy").textContent = "copied"; }
  catch { $("copy").textContent = "couldn’t copy"; }
  setTimeout(() => ($("copy").textContent = "copy details"), 1800);
};
$("change").onclick = async () => {
  const picked = await window.__TAURI__.dialog.open({ directory: true, defaultPath: $("dir").value });
  if (typeof picked === "string" && picked) {
    $("dir").value = /[\\/]outpost$/i.test(picked) ? picked : picked.replace(/[\\/]$/, "") + "\\Outpost";
  }
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Tab") document.body.classList.add("keys");
  if (e.key === "Escape" && !busy) invoke("finish");
});
document.addEventListener("mousedown", () => document.body.classList.remove("keys"));
document.addEventListener("contextmenu", (e) => e.preventDefault());

(async () => {
  info = await invoke("info");
  $("dir").value = info.defaultDir;
  $("version").textContent = `version ${info.version} · outpost by j+k adventures`;
  if (info.mode === "uninstall") show("uninstall");
  else if (info.mode === "update") {
    $("update-text").textContent = info.installedVersion === info.version
      ? `version ${info.version} is already here. updating puts a fresh copy in place. your business stays just as it is.`
      : `version ${info.version} replaces ${info.installedVersion}. we close the program for a moment while we update it. your business stays as it is.`;
    show("update");
  } else show("welcome");
  await win.show();
  await win.setFocus();
})();
