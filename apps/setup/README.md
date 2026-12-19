# Outpost setup (Windows)

Outpost's own setup program: one `Outpost-Setup-<version>.exe` that installs,
updates and uninstalls Outpost with screens in the app's design (the design
canvas "Windows setup screens"). It replaces the standard Windows installers
the program used before 0.2.0.

## What it does

| | |
|---|---|
| Install | Copies Outpost into `%LOCALAPPDATA%\Programs\Outpost` (changeable under "options"), adds a Start menu shortcut and, if chosen, a desktop shortcut and "open when Windows starts". Lists Outpost in Settings, Apps, with publisher j+k adventures. Per user: no administrator password. |
| Update | Run a newer setup over an installed Outpost: it closes Outpost (asks first, then insists after 5 seconds), swaps the program and keeps everything else. A copy left by the old standard installer (Outpost 0.1.x or "Small Business Management") is removed with its own uninstaller first. |
| Uninstall | Settings, Apps, Outpost, Uninstall runs `Uninstall Outpost.exe --uninstall` (a copy of the setup program) and shows the "remove the program?" screen. The folder is deleted a few seconds after it closes. |
| Kept | Outpost's sign-in and settings (`%LOCALAPPDATA%\com.jthcreative.sbm`) are kept through updates and uninstalls. |

For scripts: `--install-quiet` and `--uninstall-quiet` do the same without a
window and exit 0 on success.

## How it is put together

- `ui/`: the screens (plain HTML, CSS and JavaScript, fonts and logos included,
  nothing loaded from the internet). Dark mode follows Windows' setting.
- `src-tauri/src/ops.rs`: the work itself (files, shortcuts, registry).
- `src-tauri/build.rs`: packs the Outpost program inside. CI builds Outpost
  first and passes its `.exe` in `OUTPOST_PAYLOAD`.
- The window is a borderless, see-through 640 × 460 frame holding the 600 × 420
  card, so the corners can be rounded and the shadow soft on Windows 10 and 11.

The setup program draws its screens with Microsoft WebView2, which Windows 11
always has and Windows 10 nearly always has. Without it, a plain Windows
message offers Microsoft's download.

## Building

GitHub does it (workflow `.github/workflows/windows-app.yml`): it builds
Outpost, packs it into the setup program, then installs, reinstalls and
uninstalls it for real on a Windows machine before keeping
`Outpost-Setup-<version>.exe` under the run's "Artifacts". The versions in
`apps/desktop/src-tauri/tauri.conf.json` and `apps/setup/src-tauri/tauri.conf.json`
must match.

It isn't signed with a code-signing certificate yet, so Windows SmartScreen
says "Windows protected your PC" the first time: More info, then Run anyway.
