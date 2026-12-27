import { relative } from "node:path";
import { getWorkerAssetsDir } from "@cloudflare/build-output-utils";
import { defineConfig, devices } from "@playwright/test";
// Run after bun run build. This uses the production service worker and no API mocks.
// E2E_PORT moves the server, as in playwright.config.ts; the update test
// serves its own copy on the next port.
const clientDir = relative(process.cwd(), getWorkerAssetsDir(process.cwd()));
const port = Number(process.env.E2E_PORT ?? 5195);
export default defineConfig({
  testDir: "./test/e2e",
  outputDir: "./test-results/pwa",
  testMatch: ["reader-pwa.spec.ts", "reader-pwa-update.spec.ts"],
  timeout: 60_000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://127.0.0.1:${port}`,
    serviceWorkers: "allow",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // http.server queues only 5 connections and resets the rest, which the
    // service worker's precache burst exceeds while the page loads modules.
    command: `python3 -c "import functools, http.server as h; h.ThreadingHTTPServer.request_queue_size = 256; h.test(HandlerClass=functools.partial(h.SimpleHTTPRequestHandler, directory='${clientDir}'), ServerClass=h.ThreadingHTTPServer, port=${port}, bind='127.0.0.1')"`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
