import { defineConfig } from "@playwright/test";

const port = Number(process.env.DAMAI_TEST_PORT ?? 4282);
const baseURL = "http://127.0.0.1:" + port;
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8000 },
  use: {
    baseURL,
    viewport: { width: 1380, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: {
    command:
      "bun run build && bun run preview --host 127.0.0.1 --port " +
      port +
      " --strictPort --bypass-lock",
    url: baseURL,
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
