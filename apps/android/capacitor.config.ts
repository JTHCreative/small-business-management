import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.jthcreative.outpost",
  appName: "Outpost",
  webDir: "www",
  loggingBehavior: "debug",
  server: {
    // The live app. OUTPOST_URL points a test build at a local copy instead.
    url: process.env.OUTPOST_URL || "https://small-business-manager-e879e.web.app",
    // Shown when the live app can't be reached.
    errorPath: "offline.html",
  },
  plugins: {
    // The live page draws behind the status bar (viewport-fit=cover in apps/web/index.html).
    SystemBars: { initialViewportFitValueHint: "cover" },
  },
};

export default config;
