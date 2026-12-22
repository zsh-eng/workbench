// Replay a warm update in Chromium or WebKit with the production files, cache and
// Workbox installer. Serve the same bytes and network profile in every trial.
// Run via bun run heavy bun run benchmark:updates OLD.json DIST [REPEATS].
import { createHash, X509Certificate } from "node:crypto";
import { chromium, webkit } from "@playwright/test";
import { createSecureServer } from "node:http2";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { once } from "node:events";
import assert from "node:assert/strict";
import { changedFiles } from "../src/manifest.ts";

const [before, dist, repeats = "3"] = process.argv.slice(2);
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const assets = json(join(dist, "sw-precache.json"));
const delta = changedFiles(json(before), assets);
assert(delta.length, "Choose two different releases");
const expected = delta.map((entry) => "/" + entry.url).sort();
const content = new Map(
  assets.map(({ url }) => ["/" + url, gzipSync(readFileSync(join(dist, url)))]),
);
const bundle = execFileSync(
  "bun",
  [
    "build",
    join(import.meta.dirname, "worker.ts"),
    "--target=browser",
    "--minify",
    "--define",
    'process.env.NODE_ENV="production"',
  ],
  { encoding: "utf8" },
);
function script(entries, mode, limit) {
  return gzipSync(
    "self.trial=" + JSON.stringify({ entries, mode, limit }) + ";\n" + bundle,
  );
}
// Installing just the common files warms the cache, including real response
// bodies. Each sample starts in a fresh context with no HTTP cache hits.
const seed = script(
  assets.filter((entry) => !delta.includes(entry)),
  "fixed",
  8,
);
const pem = execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
    "-keyout",
    "/dev/stdout",
    "-out",
    "/dev/stdout",
  ],
  { stdio: ["ignore", "pipe", "ignore"] },
);
const server = createSecureServer({ key: pem, cert: pem, allowHTTP1: true });
let update;
let available;
let requests;
let profile;
server.on("request", (req, res) => {
  const path = new URL(req.url, "https://localhost").pathname;
  if (path === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end('<link rel="icon" href="data:,">');
    return;
  }
  const sw = path === "/sw.js";
  const body = sw ? (update ?? seed) : content.get(path);
  if (!body) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader("Content-Encoding", "gzip");
  res.setHeader("Cache-Control", "no-store");
  if (sw) res.setHeader("Content-Type", "text/javascript");
  if (!update) {
    res.end(body);
    return;
  }
  // A fixed delay per request and one shared bandwidth budget. Schedule
  // whole compressed responses in request order, not a full TCP model.
  const start = performance.now();
  available =
    Math.max(start + profile.delay, available) +
    body.length / (125 * profile.mbps);
  const request = { path, start, bytes: body.length, http: req.httpVersion };
  requests.push(request);
  setTimeout(() => {
    request.end = performance.now();
    res.end(body);
  }, available - start);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const key = new X509Certificate(pem).publicKey.export({
  type: "spki",
  format: "der",
});
const thumbprint = createHash("sha256").update(key).digest("base64");
const useWebKit = process.env.BROWSER === "webkit";
const launch = () =>
  useWebKit
    ? webkit.launch()
    : chromium.launch({
        args: ["--ignore-certificate-errors-spki-list=" + thumbprint],
      });

async function phase(name, work) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error(name + " timed out")), 60000);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function measure(browser, mode, limit) {
  const context = await browser.newContext({ ignoreHTTPSErrors: useWebKit });
  try {
    update = null;
    const page = await context.newPage();
    await page.goto("https://127.0.0.1:" + server.address().port);
    await phase(
      "Seed",
      page.evaluate(async () => {
        await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
      }),
    );
    await page.reload();
    requests = [];
    available = 0;
    update = script(assets, mode, limit);
    const ms = await phase(
      "Update",
      page.evaluate(async () => {
        if (!navigator.serviceWorker.controller)
          throw Error("No active worker");
        const reg = await navigator.serviceWorker.ready;
        const begin = performance.now();
        await reg.update();
        const worker = reg.installing;
        if (worker)
          await new Promise((resolve, reject) => {
            worker.onstatechange = () => {
              if (worker.state === "installed") resolve();
              if (worker.state === "redundant") reject(Error("Install failed"));
            };
          });
        if (!reg.waiting) throw Error("No waiting worker");
        return Math.round(performance.now() - begin);
      }),
    );
    const files = requests.filter((r) => r.path !== "/sw.js");
    assert.deepEqual(files.map((r) => r.path).sort(), expected);
    const peak = Math.max(
      ...files.map(
        (r) =>
          files.filter((q) => q.start <= r.start && q.end > r.start).length,
      ),
    );
    assert(peak <= limit);
    const zero = requests[0].start;
    console.log(
      JSON.stringify({
        engine: browser.browserType().name(),
        version: browser.version(),
        profile,
        mode,
        limit,
        ms,
        peak,
        requests: requests.map((r) => ({
          ...r,
          start: Math.round(r.start - zero),
          end: Math.round(r.end - zero),
        })),
      }),
    );
    console.error(profile.delay, mode, limit, ms + "ms", peak + " in flight");
  } finally {
    await context.close();
  }
}
try {
  const variants = [1, 2, 4, 6, 8, 12, 16, 24, 32].flatMap((n) =>
    n === 1
      ? [["fixed", 1]]
      : [
          ["fixed", n],
          ["queue", n],
        ],
  );
  const profiles = [
    { delay: 20, mbps: 50 },
    { delay: 120, mbps: 5 },
  ];
  for (let run = 0; run < Number(repeats); run++) {
    // A long-lived WebKit process can stall at the 64th context.
    const browser = await launch();
    console.error(
      browser.browserType().name(),
      browser.version(),
      delta.length,
      "changed of",
      assets.length,
    );
    try {
      for (profile of profiles) {
        for (const [mode, limit] of variants)
          await measure(browser, mode, limit);
        variants.reverse();
      }
    } finally {
      await browser.close();
    }
    profiles.reverse();
    variants.push(...variants.splice(0, 5));
  }
} finally {
  server.close();
}
