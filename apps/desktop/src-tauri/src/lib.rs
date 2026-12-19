//! The Windows program. Its window shows the live app at
//! https://small-business-manager-e879e.web.app, so every deploy of the website
//! reaches the program too. The program adds the two things a website in a
//! window cannot do on its own: Google sign-in (Google refuses sign-ins inside
//! an app's built-in browser, so it happens in the person's own browser) and
//! opening outside links in that browser.

mod google_sign_in;

use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

/// The live app. The window loads it (see tauri.conf.json) and the browser
/// sign-in page lives under it.
pub const SITE: &str = "https://small-business-manager-e879e.web.app";

/// Opens a web, email or phone link in the person's default program.
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|_| "That isn't a link.".to_string())?;
    if !matches!(parsed.scheme(), "https" | "http" | "mailto" | "tel") {
        return Err("Only web, email and phone links can be opened.".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Opening the program a second time brings the open window forward instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        // Remembers the window's size and position between runs.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            google_sign_in::google_sign_in,
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("error while running the program");
}
