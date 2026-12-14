import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // design/tokens.css lives at the repo root so every platform shell shares it.
    fs: { allow: ["../.."] },
  },
  test: { include: ["src/**/*.test.ts"] },
});
