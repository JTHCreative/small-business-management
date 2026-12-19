# Windows program

A real Windows program (installer, Start menu entry, taskbar icon, its own
window) built with [Tauri](https://tauri.app). Its window shows the live app at
https://small-business-manager-e879e.web.app, so **every website deploy reaches
the program too**: there is nothing to reinstall for ordinary changes.

## What the program adds to the website

| | How |
|---|---|
| Google sign-in | Google won't sign anyone in inside a program's built-in window. The program opens `/desktop-sign-in` in the person's own browser, which signs in and hands Google's tokens back to a listener on this computer only (`127.0.0.1`, random port, random one-time code). Code: `src-tauri/src/google_sign_in.rs`, `apps/web/src/auth/DesktopSignIn.tsx`. Email and password sign-in works as on the website. |
| Outside links | Links to other sites (file downloads, Square, Etsy pages), email and phone links open in the default browser or app. Code: `routeExternalLinks` in `apps/web/src/lib/desktop.ts`. |
| One window | Opening the program again brings the open window forward. |
| Remembers its size | The window comes back where it was left. |

The live site may only call the two commands above (`capabilities/default.json`);
no other site loaded in the window can call anything.

## The installer's look

The setup program (`…-setup.exe`) and the `.msi` use the app's cream and ink
colours, the Outpost icon, and its lowercase voice. The artwork is drawn in
`installer/art.html` from the design tokens and saved as the `.bmp` files next
to it (Windows installers only take bitmaps at these exact sizes). Colours and
wording are in `installer/hooks.nsh`. The installer works for the current user
only, so it asks for no administrator password.

To change the artwork: edit `art.html`, render each box (`#side`, `#head`,
`#dlg`, `#ban`) at its exact size with a headless browser at 1x, and save them
as 24-bit `.bmp` under the same names.

## Getting the installer

GitHub builds it on a Windows machine whenever anything under `apps/desktop/`
changes (workflow `.github/workflows/windows-app.yml`), or on demand from the
repository's **Actions** tab, "Windows app", "Run workflow". On the finished
run's page, download **windows-installers** under "Artifacts". It holds:

- `Outpost_0.1.2_x64_en-US.msi`: the usual Windows installer
- `Outpost_0.1.2_x64-setup.exe`: the setup program in the app's style (recommended)

Either one installs the program. The installer is not signed with a
code-signing certificate yet, so Windows SmartScreen says "Windows protected
your PC" the first time: choose **More info**, then **Run anyway**.

## Building on your own Windows computer

Needs [Rust](https://rustup.rs), Node 22, and the Microsoft C++ Build Tools
(the Rust installer offers them). Then, from the repository root:

```bash
npm install
npm run build -w @sbm/desktop
```

The installers land in `apps/desktop/src-tauri/target/release/bundle/`.
`npm run dev -w @sbm/desktop` opens the program without installing it.

## When the program itself needs a new version

Only changes under `apps/desktop/` (window settings, icon, the sign-in
listener) need a new installer. Raise `version` in `src-tauri/tauri.conf.json`
and `src-tauri/Cargo.toml`, let the workflow build, and install over the old one.

## Later

- **Code-signing certificate** to remove the SmartScreen warning.
- **Self-updating program** (Tauri's updater) if program-side changes become frequent.
- **Offline screen**: with no internet the window shows a plain error page.

## The name and icon

The program is **Outpost** (Outpost by j+k adventures: small business manager).
Logo files are in `design/assets/`: `outpost-logo-light.png` is the original
artwork, for dark grounds; `outpost-logo-ink.png` has its pale parts in the app's
ink, for cream grounds; `outpost-icon.png` is the awning on a rounded dark tile,
the source of every program icon (`npm run icons -w @sbm/desktop`).

Renaming from "Small Business Management" (0.1.1 and earlier) makes Windows see a
new program: uninstall the old one from Settings, Apps.
