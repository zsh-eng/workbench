import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The real app against the local shared API, with a fresh database per run.
// E2E_PORT, E2E_PREVIEW_PORT, E2E_API_PORT and E2E_INSPECTOR_PORT move the
// servers, so two worktrees can run at once.
// Workers load this file too, and reuse the runner's directory: the release
// test copies the production build from it.
const state = (process.env.ARCTIC_E2E_STATE ??= mkdtempSync(
  join(tmpdir(), "arctic-web-test-"),
));
const port = process.env.E2E_PORT ?? "5186";
const previewPort = process.env.E2E_PREVIEW_PORT ?? "5187";
const apiPort = process.env.E2E_API_PORT ?? "8792";
const inspector = process.env.E2E_INSPECTOR_PORT
  ? `SHARED_INSPECTOR_PORT=${process.env.E2E_INSPECTOR_PORT} `
  : "";
const preview = `http://localhost:${previewPort}`;
// tests/opening.spec.ts serves the production build itself, so it can hold
// requests open; it signs in, so the API trusts it.
const opening = `http://localhost:${process.env.E2E_OPENING_PORT ?? "5189"}`;

export default defineConfig({
  testDir: "./tests",
  // Locally, a stack that is already running is reused; this checks it.
  globalSetup: "./tests/global-setup.ts",
  // Each test signs up its own account, so tests run in parallel.
  fullyParallel: true,
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${port}`,
    headless: true,
    viewport: { width: 1280, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "dev", testIgnore: /(offline|opening|releases)\.spec\.ts$/ },
    {
      name: "webkit",
      testMatch:
        /(carousel|cutover|find|history|resume|selection-actions|magazines|thoughts)\.spec\.ts$/,
      use: { browserName: "webkit" },
    },
    // Only a production build registers the service worker.
    {
      name: "production",
      testMatch: /(offline|opening|releases|shelf-sync)\.spec\.ts$/,
      use: { baseURL: preview },
    },
  ],
  // Playwright starts these in order: the stack builds local-sync before the
  // production build needs it.
  webServer: [
    {
      command: `SHARED_APPS=arctic/Browser SHARED_PERSIST_TO=${state} SHARED_APP_PORT=${port} SHARED_API_PORT=${apiPort} SHARED_EXTRA_ORIGINS=${preview},${opening} ${inspector}bun ../../../scripts/dev-shared.ts`,
      url: `http://localhost:${port}`,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `VITE_SHARED_API_URL=http://localhost:${apiPort} bun run vp build --outDir ${state}/dist --logLevel warn && bun run vp preview --outDir ${state}/dist --port ${previewPort} --strictPort`,
      url: preview,
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
