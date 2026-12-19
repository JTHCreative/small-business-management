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

## Getting the installer

Outpost is installed with its own setup program, `Outpost-Setup-<version>.exe`
(see `apps/setup/README.md`). GitHub builds both whenever anything under
`apps/desktop/` or `apps/setup/` changes, or on demand from the repository's
**Actions** tab, "Windows app", "Run workflow". On the finished run's page,
download **outpost-setup** under "Artifacts".

## Building on your own Windows computer

Needs [Rust](https://rustup.rs), Node 22, and the Microsoft C++ Build Tools
(the Rust installer offers them). Then, from the repository root:

```bash
npm install
npm run build -w @sbm/desktop
```

The program lands in `apps/desktop/src-tauri/target/release/`; the setup program that carries it is built as `apps/setup/README.md` describes.
`npm run dev -w @sbm/desktop` opens the program without installing it.

## When the program itself needs a new version

Only changes under `apps/desktop/` (window settings, icon, the sign-in
listener) need a new setup program. Raise `version` in `src-tauri/tauri.conf.json`
and `src-tauri/Cargo.toml` here and in `apps/setup`, let the workflow build, and
run the new setup program: it updates the installed copy.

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

The setup program removes a copy installed by the old standard installer
("Small Business Management" 0.1.1 or Outpost 0.1.2) before installing.
