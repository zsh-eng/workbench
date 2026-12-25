import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  // The shared app suite clears its own output directory on startup.
  outputDir: "./e2e/test-results",
  testMatch: "opfs.spec.ts",
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  workers: 1,
  timeout: 60_000,
});
