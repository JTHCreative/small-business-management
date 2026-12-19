#![cfg_attr(not(windows), allow(dead_code))]
//! The work behind the setup screens: files, shortcuts and Windows' list of
//! installed apps. Everything is per user (no administrator password):
//!
//! | What | Where |
//! |---|---|
//! | The program | `%LOCALAPPDATA%\Programs\Outpost\Outpost.exe` (folder can be changed) |
//! | Its uninstaller | `Uninstall Outpost.exe` next to it: a copy of this setup program |
//! | Start menu | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Outpost.lnk` |
//! | Desktop (optional) | `Outpost.lnk` on the desktop |
//! | Start with Windows (optional) | `HKCU\...\CurrentVersion\Run`, value `Outpost` |
//! | Installed apps entry | `HKCU\...\CurrentVersion\Uninstall\Outpost` |
//!
//! Outpost's sign-in and settings live in its own data folder
//! (`%LOCALAPPDATA%\com.jthcreative.sbm`), which updates and uninstalls keep,
//! so reinstalling picks up where the person left off.

use crate::{Failure, PAYLOAD};
use std::path::PathBuf;

pub struct Choices {
    pub dir: PathBuf,
    pub desktop_shortcut: bool,
    pub start_with_windows: bool,
    pub version: String,
}

pub const EXE: &str = "Outpost.exe";
pub const UNINSTALLER: &str = "Uninstall Outpost.exe";
/// Program files of earlier Outpost builds, closed before replacing anything.
pub const RUNNING_NAMES: [&str; 2] = [EXE, "Small Business Management.exe"];
/// Marks the Installed apps entry as this setup program's own.
pub const OURS: &str = "outpost-setup";

fn other(details: impl ToString, changed: bool) -> Failure {
    Failure { kind: "other", details: details.to_string(), changed }
}

/// A locked file (Windows error 32, or 5 for a running program) usually means Outpost is open.
fn from_io(e: std::io::Error, what: &str, changed: bool) -> Failure {
    let kind = match e.raw_os_error() {
        Some(32) | Some(5) => "in-use",
        _ => "other",
    };
    Failure { kind, details: format!("{what}: {e}"), changed }
}

pub fn default_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    base.join("Programs").join("Outpost")
}

#[cfg(windows)]
pub use self::windows::*;

#[cfg(windows)]
mod windows {
    use super::*;
    use std::fs;
    use std::os::windows::process::CommandExt;
    use std::path::Path;
    use std::process::Command;
    use std::time::{Duration, Instant};
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    const UNINSTALL_ROOT: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// Entries left by the standard installer of earlier builds.
    const LEGACY_ENTRIES: [&str; 2] = ["Outpost", "Small Business Management"];
    const NO_WINDOW: u32 = 0x0800_0000;
    const DETACHED: u32 = 0x0000_0008;

    fn hkcu() -> RegKey {
        RegKey::predef(HKEY_CURRENT_USER)
    }

    fn entry(name: &str) -> Option<RegKey> {
        hkcu().open_subkey_with_flags(format!(r"{UNINSTALL_ROOT}\{name}"), KEY_READ).ok()
    }

    fn is_ours(key: &RegKey) -> bool {
        key.get_value::<String, _>("InstalledBy").map(|v| v == OURS).unwrap_or(false)
    }

    pub fn installed_version() -> Option<String> {
        LEGACY_ENTRIES
            .iter()
            .filter_map(|n| entry(n))
            .find_map(|k| k.get_value::<String, _>("DisplayVersion").ok())
    }

    fn installed_dir() -> Option<PathBuf> {
        entry("Outpost")
            .filter(is_ours)
            .and_then(|k| k.get_value::<String, _>("InstallLocation").ok())
            .map(PathBuf::from)
    }

    /// `%VAR%` in registry paths such as `%USERPROFILE%\Desktop`.
    fn expand(s: &str) -> String {
        let mut out = String::new();
        let mut rest = s;
        while let Some(a) = rest.find('%') {
            out.push_str(&rest[..a]);
            match rest[a + 1..].find('%') {
                Some(b) => {
                    let name = &rest[a + 1..a + 1 + b];
                    out.push_str(&std::env::var(name).unwrap_or_else(|_| format!("%{name}%")));
                    rest = &rest[a + 2 + b..];
                }
                None => {
                    out.push_str(&rest[a..]);
                    rest = "";
                }
            }
        }
        out.push_str(rest);
        out
    }

    fn shell_folder(name: &str, fallback: &str) -> PathBuf {
        hkcu()
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders")
            .and_then(|k| k.get_value::<String, _>(name))
            .map(|v| PathBuf::from(expand(&v)))
            .unwrap_or_else(|_| PathBuf::from(expand(fallback)))
    }

    fn start_menu_link() -> PathBuf {
        shell_folder("Programs", r"%APPDATA%\Microsoft\Windows\Start Menu\Programs").join("Outpost.lnk")
    }

    fn desktop_link() -> PathBuf {
        shell_folder("Desktop", r"%USERPROFILE%\Desktop").join("Outpost.lnk")
    }

    fn hidden(cmd: &mut Command) -> &mut Command {
        cmd.creation_flags(NO_WINDOW)
    }

    fn is_running(name: &str) -> bool {
        hidden(Command::new("tasklist").args(["/FI", &format!("IMAGENAME eq {name}"), "/NH"]))
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains(&name.to_lowercase()))
            .unwrap_or(false)
    }

    /// Asks Outpost to close, as clicking its X would, then insists after a few seconds.
    fn close_running() {
        for name in RUNNING_NAMES {
            if !is_running(name) {
                continue;
            }
            let _ = hidden(Command::new("taskkill").args(["/IM", name])).status();
            let until = Instant::now() + Duration::from_secs(5);
            while is_running(name) && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(250));
            }
            if is_running(name) {
                let _ = hidden(Command::new("taskkill").args(["/F", "/IM", name])).status();
                std::thread::sleep(Duration::from_millis(500));
            }
        }
    }

    /// Runs an earlier standard installer's own uninstaller, silently, and waits for it.
    fn remove_legacy() -> Result<(), Failure> {
        for name in LEGACY_ENTRIES {
            let Some(key) = entry(name) else { continue };
            if is_ours(&key) {
                continue;
            }
            let uninstaller: String = key.get_value("UninstallString").unwrap_or_default();
            let uninstaller = uninstaller.trim().trim_matches('"').to_string();
            let location: String = key.get_value("InstallLocation").unwrap_or_default();
            drop(key);
            if !uninstaller.is_empty() && Path::new(&uninstaller).exists() {
                // `_?=` makes an NSIS uninstaller run in place and wait, instead of
                // copying itself to a temporary folder and returning at once.
                let mut cmd = Command::new(&uninstaller);
                cmd.arg("/S");
                if !location.is_empty() {
                    cmd.raw_arg(format!("_?={location}"));
                }
                let status = hidden(&mut cmd).status().map_err(|e| other(format!("removing {name}: {e}"), true))?;
                if !status.success() {
                    return Err(other(format!("the old {name} uninstaller stopped (exit {status})"), true));
                }
            }
            if !location.is_empty() {
                let _ = fs::remove_dir_all(&location);
            }
            let _ = hkcu().delete_subkey_all(format!(r"{UNINSTALL_ROOT}\{name}"));
        }
        Ok(())
    }

    fn link(target: &Path, dir: &Path, at: &Path) -> std::io::Result<()> {
        if let Some(parent) = at.parent() {
            fs::create_dir_all(parent)?;
        }
        let shortcut_error = |e: mslnk::MSLinkError| std::io::Error::other(e.to_string());
        let mut sl = mslnk::ShellLink::new(target).map_err(shortcut_error)?;
        sl.set_working_dir(Some(dir.to_string_lossy().into_owned()));
        sl.set_name(Some("Outpost, small business manager".into()));
        sl.create_lnk(at).map_err(shortcut_error)
    }

    pub fn install(c: &Choices, progress: &dyn Fn(u8, &str)) -> Result<(), Failure> {
        if PAYLOAD.is_empty() {
            return Err(other("this setup program was built without Outpost inside it", false));
        }
        progress(8, "closing outpost");
        close_running();

        progress(20, "tidying up the older version");
        remove_legacy()?;

        progress(40, "copying the program");
        let dir = &c.dir;
        fs::create_dir_all(dir).map_err(|e| from_io(e, "making the folder", false))?;
        let exe = dir.join(EXE);
        let fresh = dir.join("Outpost.exe.new");
        fs::write(&fresh, PAYLOAD).map_err(|e| from_io(e, "copying the program", true))?;
        fs::rename(&fresh, &exe).map_err(|e| {
            let _ = fs::remove_file(&fresh);
            from_io(e, "replacing the program", true)
        })?;
        let me = std::env::current_exe().map_err(|e| other(e, true))?;
        let uninstaller = dir.join(UNINSTALLER);
        if me != uninstaller {
            fs::copy(&me, &uninstaller).map_err(|e| from_io(e, "copying the uninstaller", true))?;
        }

        progress(70, "adding shortcuts");
        link(&exe, dir, &start_menu_link()).map_err(|e| from_io(e, "start menu shortcut", true))?;
        if c.desktop_shortcut {
            link(&exe, dir, &desktop_link()).map_err(|e| from_io(e, "desktop shortcut", true))?;
        } else {
            let _ = fs::remove_file(desktop_link());
        }

        progress(88, "adding it to your apps");
        let (run, _) = hkcu().create_subkey(RUN_KEY).map_err(|e| other(e, true))?;
        if c.start_with_windows {
            run.set_value("Outpost", &format!("\"{}\"", exe.display())).map_err(|e| other(e, true))?;
        } else {
            let _ = run.delete_value("Outpost");
        }
        let (key, _) = hkcu()
            .create_subkey_with_flags(format!(r"{UNINSTALL_ROOT}\Outpost"), KEY_WRITE)
            .map_err(|e| other(e, true))?;
        let size_kb = ((PAYLOAD.len() as u64 + me.metadata().map(|m| m.len()).unwrap_or(0)) / 1024) as u32;
        let strings = [
            ("DisplayName", "Outpost".to_string()),
            ("DisplayVersion", c.version.clone()),
            ("Publisher", "j+k adventures".into()),
            ("DisplayIcon", format!("{},0", exe.display())),
            ("InstallLocation", dir.display().to_string()),
            ("UninstallString", format!("\"{}\" --uninstall", uninstaller.display())),
            ("QuietUninstallString", format!("\"{}\" --uninstall-quiet", uninstaller.display())),
            ("InstalledBy", OURS.into()),
        ];
        for (name, value) in strings {
            key.set_value(name, &value).map_err(|e| other(e, true))?;
        }
        for (name, value) in [("NoModify", 1u32), ("NoRepair", 1), ("EstimatedSize", size_kb)] {
            key.set_value(name, &value).map_err(|e| other(e, true))?;
        }
        progress(100, "all set");
        Ok(())
    }

    pub fn uninstall(progress: &dyn Fn(u8, &str)) -> Result<(), Failure> {
        let dir = installed_dir()
            .or_else(|| std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)))
            .ok_or_else(|| other("couldn't find where outpost is installed", false))?;
        progress(15, "closing outpost");
        close_running();

        progress(45, "removing the program");
        let exe = dir.join(EXE);
        if exe.exists() {
            fs::remove_file(&exe).map_err(|e| from_io(e, "removing the program", false))?;
        }

        progress(75, "removing shortcuts");
        let _ = fs::remove_file(start_menu_link());
        let _ = fs::remove_file(desktop_link());
        if let Ok(run) = hkcu().open_subkey_with_flags(RUN_KEY, KEY_WRITE) {
            let _ = run.delete_value("Outpost");
        }
        let _ = hkcu().delete_subkey_all(format!(r"{UNINSTALL_ROOT}\Outpost"));
        progress(100, "removed");
        Ok(())
    }

    /// Deletes the install folder a couple of seconds after the uninstaller exits.
    pub fn schedule_self_cleanup() {
        let Ok(me) = std::env::current_exe() else { return };
        // Only ever the folder this uninstaller was installed into.
        if me.file_name().and_then(|n| n.to_str()) != Some(UNINSTALLER) {
            return;
        }
        let Some(dir) = me.parent() else { return };
        let _ = Command::new("cmd")
            .raw_arg(format!("/d /c ping 127.0.0.1 -n 3 >NUL & rmdir /s /q \"{}\"", dir.display()))
            .current_dir(std::env::temp_dir())
            .creation_flags(NO_WINDOW | DETACHED)
            .spawn();
    }

    pub fn launch() -> std::io::Result<()> {
        let dir = installed_dir().unwrap_or_else(default_dir);
        Command::new(dir.join(EXE)).current_dir(&dir).creation_flags(DETACHED).spawn().map(|_| ())
    }

    pub fn webview2_present() -> bool {
        const CLIENT: &str = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        let places = [
            (RegKey::predef(HKEY_LOCAL_MACHINE), format!(r"SOFTWARE\WOW6432Node\{CLIENT}")),
            (RegKey::predef(HKEY_LOCAL_MACHINE), format!(r"SOFTWARE\{CLIENT}")),
            (hkcu(), format!(r"Software\{CLIENT}")),
        ];
        places.iter().any(|(root, path)| {
            root.open_subkey(path)
                .and_then(|k| k.get_value::<String, _>("pv"))
                .map(|v| !v.is_empty() && v != "0.0.0.0")
                .unwrap_or(false)
        })
    }

    pub fn explain_missing_webview2() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDOK, MB_ICONINFORMATION, MB_OKCANCEL};
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let text = wide(
            "Outpost needs Microsoft WebView2, a free part of Windows that this computer doesn't have yet.\n\n\
             Choose OK to download it from Microsoft, install it, then open this setup program again.",
        );
        let title = wide("Outpost setup");
        let answer = unsafe {
            MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OKCANCEL | MB_ICONINFORMATION)
        };
        if answer == IDOK {
            let _ = Command::new("cmd")
                .raw_arg("/d /c start \"\" \"https://go.microsoft.com/fwlink/p/?LinkId=2124703\"")
                .creation_flags(NO_WINDOW)
                .spawn();
        }
    }
}

// Stand-ins so the setup program also compiles (and its screens can be tried)
// on other systems. Installing is only possible on Windows.
#[cfg(not(windows))]
pub use self::elsewhere::*;

#[cfg(not(windows))]
mod elsewhere {
    use super::*;

    pub fn installed_version() -> Option<String> {
        None
    }
    pub fn install(_: &Choices, progress: &dyn Fn(u8, &str)) -> Result<(), Failure> {
        progress(8, "closing outpost");
        let _ = PAYLOAD.len();
        Err(other("outpost can only be installed on windows", false))
    }
    pub fn uninstall(_: &dyn Fn(u8, &str)) -> Result<(), Failure> {
        Err(other("outpost can only be removed on windows", false))
    }
    pub fn schedule_self_cleanup() {}
    pub fn launch() -> std::io::Result<()> {
        Err(std::io::Error::other("windows only"))
    }
    pub fn webview2_present() -> bool {
        true
    }
    pub fn explain_missing_webview2() {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locked_files_read_as_in_use() {
        assert_eq!(from_io(std::io::Error::from_raw_os_error(32), "x", true).kind, "in-use");
        assert_eq!(from_io(std::io::Error::from_raw_os_error(5), "x", true).kind, "in-use");
        assert_eq!(from_io(std::io::Error::from_raw_os_error(2), "x", true).kind, "other");
    }

    #[test]
    fn default_folder_is_per_user_programs() {
        let d = default_dir();
        assert!(d.ends_with("Programs/Outpost") || d.ends_with(r"Programs\Outpost"));
    }
}
