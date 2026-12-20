//! Outpost's own setup program for Windows.
//!
//! One file does three jobs:
//! - **Install** (double-clicked): copies the Outpost program it carries
//!   inside itself to `%LOCALAPPDATA%\Programs\Outpost`, adds Start menu (and
//!   optionally desktop) shortcuts, and lists Outpost in Windows' Installed
//!   apps with this same file as its uninstaller. No administrator password.
//! - **Update**: the same, when an older Outpost is already installed. A copy
//!   left by the earlier standard installer (Outpost 0.1.x or "Small Business
//!   Management") is removed with its own uninstaller first.
//! - **Uninstall** (`--uninstall`, as Windows' Installed apps runs it).
//!
//! The screens live in `../ui` and follow the design canvas "Windows setup
//! screens". For scripts and tests, `--install-quiet` and `--uninstall-quiet`
//! do the same work with no window and report through the exit code.

mod ops;

use serde::Serialize;
use tauri::{Emitter, Manager};

/// The Outpost program, built just before this one (see build.rs).
pub static PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.bin"));

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Info {
    version: String,
    /// "install", "update" or "uninstall".
    mode: &'static str,
    installed_version: Option<String>,
    default_dir: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub pct: u8,
    pub label: String,
}

/// What the screens show when something fails.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    /// "in-use" (a file was locked, usually because Outpost is open) or "other".
    pub kind: &'static str,
    /// Plain details, for "copy details".
    pub details: String,
    /// Whether anything on the computer had been changed when it failed.
    pub changed: bool,
}

fn uninstall_mode() -> bool {
    std::env::args().any(|a| a == "--uninstall")
}

#[tauri::command]
fn info(app: tauri::AppHandle) -> Info {
    let installed = ops::installed_version();
    Info {
        version: app.package_info().version.to_string(),
        mode: if uninstall_mode() {
            "uninstall"
        } else if installed.is_some() {
            "update"
        } else {
            "install"
        },
        installed_version: installed,
        default_dir: ops::default_dir().to_string_lossy().into_owned(),
    }
}

#[tauri::command]
async fn install(
    app: tauri::AppHandle,
    dir: String,
    desktop_shortcut: bool,
    start_with_windows: bool,
) -> Result<(), Failure> {
    let version = app.package_info().version.to_string();
    let progress = {
        let app = app.clone();
        move |pct: u8, label: &str| {
            let _ = app.emit("progress", Progress { pct, label: label.into() });
        }
    };
    tauri::async_runtime::spawn_blocking(move || {
        ops::install(
            &ops::Choices { dir: dir.into(), desktop_shortcut, start_with_windows, version },
            &progress,
        )
    })
    .await
    .unwrap_or_else(|e| Err(Failure { kind: "other", details: e.to_string(), changed: false }))
}

#[tauri::command]
async fn uninstall(app: tauri::AppHandle) -> Result<(), Failure> {
    let progress = {
        let app = app.clone();
        move |pct: u8, label: &str| {
            let _ = app.emit("progress", Progress { pct, label: label.into() });
        }
    };
    tauri::async_runtime::spawn_blocking(move || ops::uninstall(&progress))
        .await
        .unwrap_or_else(|e| Err(Failure { kind: "other", details: e.to_string(), changed: false }))
}

/// Opens the installed Outpost.
#[tauri::command]
fn open_outpost() -> Result<(), String> {
    ops::launch().map_err(|e| e.to_string())
}

/// Closes the setup window. After an uninstall, the uninstaller's own folder is
/// removed a moment after it exits (a running program can't delete itself).
#[tauri::command]
fn finish(app: tauri::AppHandle) {
    if uninstall_mode() {
        ops::schedule_self_cleanup();
    }
    app.exit(0);
}

fn quiet(flag: &str) -> Option<i32> {
    if !std::env::args().any(|a| a == flag) {
        return None;
    }
    let none = |_: u8, _: &str| {};
    let result = if flag == "--install-quiet" {
        ops::install(
            &ops::Choices {
                dir: ops::default_dir(),
                desktop_shortcut: false,
                start_with_windows: false,
                version: env!("CARGO_PKG_VERSION").into(),
            },
            &none,
        )
    } else {
        let r = ops::uninstall(&none);
        if r.is_ok() {
            ops::schedule_self_cleanup();
        }
        r
    };
    Some(match result {
        Ok(()) => 0,
        Err(f) => {
            eprintln!("{}", f.details);
            1
        }
    })
}

pub fn run() {
    for flag in ["--install-quiet", "--uninstall-quiet"] {
        if let Some(code) = quiet(flag) {
            std::process::exit(code);
        }
    }
    // The screens are drawn by Microsoft's WebView2, which Windows 11 always has
    // and Windows 10 nearly always has. Without it, say so plainly.
    if !ops::webview2_present() {
        ops::explain_missing_webview2();
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![info, install, uninstall, open_outpost, finish])
        .setup(|app| {
            // Shown once the page has painted, so the window never flashes empty.
            if let Some(w) = app.get_webview_window("main") {
                let title = if uninstall_mode() { "Remove Outpost" } else { "Outpost setup" };
                let _ = w.set_title(title);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Outpost setup");
}
