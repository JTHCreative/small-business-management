# Android app

A real Android app (icon, opening screen, full-screen window) built with
[Capacitor](https://capacitorjs.com). Its window shows the live app at
https://small-business-manager-e879e.web.app, so **every website deploy reaches
the app too**: there is nothing to reinstall for ordinary changes. It works on
Android 8 and newer.

## What the app adds to the website

| | How |
|---|---|
| Google sign-in | Google won't sign anyone in on a web page inside an app, so Android's own account picker opens and hands Google's token to the page. Code: `OutpostPlugin.java`, `apps/web/src/lib/android.ts`. Email and password sign-in works as on the website. |
| Back button | Closes the menu, dialog or chat on top; otherwise goes back a page; on the first page, leaves the app. Code: `MainActivity.java`, `closeTopmost` in `apps/web/src/lib/android.ts`. |
| Saving files | Export CSV opens Android's "save to" screen. Code: `saveFile` in `OutpostPlugin.java`, `apps/web/src/lib/saveText.ts`. |
| Outside links | Open in the phone's browser, mail or phone app (Capacitor does this). |
| No internet | Shows `www/offline.html`, and opens the app by itself once back online. |
| Status bar | The clock and battery icons follow the app's own light or dark theme. |

Only the live site can call the two commands in `OutpostPlugin.java`. The app
asks for no phone permission except internet access.

Connecting Square or Etsy opens in the phone's browser and finishes there; the
app shows the new connection when you return to it.

## Setting up once

Until these are done, the app installs and email sign-in works, but Google
sign-in does not, and each new build has to replace the old one by hand.

### 1. Signing

Every Android app is signed with a key, like a wax seal. A phone only accepts an
update carrying the same seal. **Keep a copy of the key file somewhere safe: if
it is lost, everyone has to uninstall and reinstall.**

In [Google Cloud Shell](https://shell.cloud.google.com), a terminal in your browser:

```bash
keytool -genkeypair -keystore outpost.p12 -storetype PKCS12 -storepass outpost-release -alias outpost -keyalg RSA -keysize 3072 -validity 10950 -dname "CN=Outpost"
```

Show the seal's fingerprint, which is not secret, for step 2:

```bash
keytool -list -v -keystore outpost.p12 -storepass outpost-release | grep SHA1:
```

Print the key as text, for GitHub:

```bash
base64 -w0 outpost.p12; echo
```

On GitHub: **Settings, Secrets and variables, Actions, New repository secret**.
Name it `ANDROID_SIGNING_KEY` and paste that text. Never put it anywhere else;
the password above is not a secret, the file is. Then download `outpost.p12`
from Cloud Shell to keep.

### 2. Google sign-in

In the [Firebase console](https://console.firebase.google.com/project/small-business-manager-e879e/settings/general):
**Project settings, Your apps, Add app, Android**. Package name
`com.jthcreative.outpost`, and paste the SHA-1 fingerprint from step 1. Skip the
remaining steps, including the `google-services.json` download: this app doesn't use it.

## Getting the app onto a phone

GitHub builds it whenever `apps/android/` changes, or on demand from the
**Actions** tab, "Android app", "Run workflow". On the finished run's page,
download **outpost-android** under "Artifacts", unzip it, and open the `.apk` on
the phone. Android asks to allow installing from that source the first time.

A file ending in `-test.apk` was built without the signing key. Uninstall it
before installing a signed one.

## When the app itself needs a new version

Only for changes under `apps/android/`. Raise `version` in `package.json` and run `npm install`;
Android refuses to replace an app with a lower version.

## Building on your own computer

Needs Node 24, Java 21 and the Android SDK (Android Studio installs both of the
latter). From the repository root:

```bash
npm install
npm run build -w @sbm/android
```

## How it is tested

The workflow installs the app on an Android emulator and uses it
(`tests/on-phone.mjs`): once showing the branch's own web app with sample data,
once showing the live site, with and without internet. The run keeps the
screenshots. Google sign-in needs a real Google account, so it can only be
checked on a real phone.

## Later

- **Play Store.** Capacitor advises against `server.url` for published apps; for
  a store release, pack the web app inside instead (`webDir`).
- **Google's developer verification** reaches more countries during 2027; after
  that, apps from unregistered developers need extra steps to install.
