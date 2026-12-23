#!/usr/bin/env bash
# Runs both parts of on-phone.mjs on the emulator that is already up. Expects the
# built apps in apks/, the sample data and the web app on this computer.
set -euo pipefail
cd "$(dirname "$0")/.."
# The phone's own 127.0.0.1 leads back to this computer: the web app, then the Firebase emulators.
for port in 4173 9099 8080 9199 5001; do adb reverse "tcp:$port" "tcp:$port"; done
adb install -r apks/debug.apk
node tests/on-phone.mjs local
adb uninstall com.jthcreative.outpost
adb install -r apks/release.apk
node tests/on-phone.mjs live
