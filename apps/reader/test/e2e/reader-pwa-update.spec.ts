import { getWorkerAssetsDir } from "@cloudflare/build-output-utils";
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  openAccountMenu,
  waitForSheet,
  importSampleBook,
  SAMPLE_BOOK_TITLE,
  waitForReaderReady,
} from "./helpers/fixtures";

// Run after bun run build, with playwright.pwa.config.ts. The test serves a
// copy of the packaged client on its own port and publishes new versions into it, so
// the service worker finds a real update.
const port = Number(process.env.E2E_PORT ?? 5195) + 1;
const origin = `http://127.0.0.1:${port}`;
let root = "";
let server: ChildProcess | null = null;
let version = 1;

/** A new version: index.html changes, so its precache revision does too. */
function publishVersion(missingFile = false, changeChunks = true): string {
  version += 1;
  const label = `version ${version}`;
  const indexPath = path.join(root, "index.html");
  const before = readFileSync(indexPath, "utf8");
  const oldRevision = createHash("md5").update(before).digest("hex");
  const after = before.replace("</body>", `<!-- ${label} --></body>`);
  const newRevision = createHash("md5").update(after).digest("hex");
  writeFileSync(indexPath, after);
  for (const file of ["sw.js", "sw-precache.json"]) {
    const target = path.join(root, file);
    const text = readFileSync(target, "utf8");
    expect(text).toContain(oldRevision);
    writeFileSync(target, text.replaceAll(oldRevision, newRevision));
  }
  if (!changeChunks) return label;
  // Simulate a release that invalidates several content-hashed chunks.
  // Keep the production files, worker and cache. Only these new URLs have
  // a 120 ms round trip, independent of the machine running the test.
  const manifest = path.join(root, "sw-precache.json");
  const worker = path.join(root, "sw.js");
  let script = readFileSync(worker, "utf8");
  const entries = JSON.parse(readFileSync(manifest, "utf8"));
  const changed = entries
    .filter(
      (entry: { url: string }) => entry.url.endsWith(".js") && entry.url.startsWith("assets/"),
    )
    .slice(0, 20);
  expect(changed).toHaveLength(20);
  for (const entry of changed) {
    const url = entry.url.replace("assets/", "assets/release-");
    if (!missingFile || entry !== changed[0])
      cpSync(path.join(root, entry.url), path.join(root, url));
    expect(script).toContain(entry.url);
    script = script.replaceAll(entry.url, url);
    entry.url = url;
  }
  writeFileSync(worker, script);
  writeFileSync(manifest, JSON.stringify(entries));
  return label;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(origin)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No server on ${origin}`);
}

test.describe.configure({ mode: "serial" });
test.use({
  baseURL: origin,
  context: async ({ browserName, playwright, context }, use) => {
    if (browserName !== "webkit") return use(context);
    // Private WebKit contexts cannot store EPUB blobs. An empty profile path
    // gives each test a fresh temporary directory, removed on close.
    const disk = await playwright.webkit.launchPersistentContext("", {
      baseURL: origin,
      serviceWorkers: "allow",
    });
    try {
      await use(disk);
    } finally {
      await disk.close();
    }
  },
});

test.beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "reader-pwa-update-"));
  cpSync(getWorkerAssetsDir(process.cwd()), root, { recursive: true });
  server = spawn(
    "python3",
    [
      "-c",
      `import functools, http.server as h, time
class Handler(h.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/assets/release-"):
            time.sleep(0.12)
        super().do_GET()
h.ThreadingHTTPServer.request_queue_size = 256
h.test(HandlerClass=functools.partial(Handler, directory=${JSON.stringify(root)}), ServerClass=h.ThreadingHTTPServer, port=${port}, bind='127.0.0.1')`,
    ],
    { stdio: "ignore" },
  );
  await waitForServer();
});

test.afterAll(() => {
  server?.kill();
  if (root) rmSync(root, { recursive: true, force: true });
});

async function openControlled(page: Page) {
  await page.context().route("https://api.zsheng.app/**", (route) => route.abort());
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, body: "" }));
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

async function checkForUpdate(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });
}

const pageHas = (page: Page, label: string) =>
  page.evaluate((text) => document.documentElement.outerHTML.includes(text), label);

for (const engine of ["chromium", "webkit"] as const) {
  test(`device artwork survives an offline reopen in ${engine}`, async ({ playwright }) => {
    const browser = await playwright[engine].launch();
    const offline = root + "-offline";
    try {
      const context = await browser.newContext({ baseURL: origin, serviceWorkers: "allow" });
      const page = await context.newPage();
      // Simulate a direct visit to Design on the static test server. The preview
      // can be visible before the first install finishes.
      await page.route(origin + "/design", (route) =>
        route.fulfill({ path: path.join(root, "index.html") }),
      );
      // Keep registration pending until the first preview has finished and
      // the second one is in flight. Both requests bypass the installing worker.
      await page.addInitScript(() => {
        const worker = navigator.serviceWorker;
        const register = worker.register.bind(worker);
        const start = new Promise<void>((resolve) => {
          window.addEventListener("start-install", () => resolve(), { once: true });
        });
        worker.register = async (...args) => {
          await start;
          return register(...args);
        };
      });
      await page.goto("/design");
      const tile = page.getByRole("region", { name: "Notices", exact: true });
      const preview = tile.locator("[data-device-model=macbook] img");
      await expect(preview).toBeVisible();
      const first = await preview.evaluate((img: HTMLImageElement) => img.currentSrc);
      await page.route(
        "**/iphone-*-320-*.webp",
        async (route) => {
          await page.evaluate(() => window.dispatchEvent(new Event("start-install")));
          await page.waitForFunction(() => !!navigator.serviceWorker.controller);
          await route.continue();
        },
        { times: 1 },
      );
      await tile.getByRole("button", { name: "Next device" }).click();
      const pending = tile.locator("[data-device-model=iphone] img");
      await expect(pending).toBeVisible({ timeout: 30_000 });
      const crossing = await pending.evaluate((img: HTMLImageElement) => img.currentSrc);
      await tile.getByRole("button", { name: "Resume", exact: true }).click();
      const notice = page.locator(".lift-toast [data-device-model=iphone] img");
      await expect(notice).toBeVisible();
      const second = await notice.evaluate((img: HTMLImageElement) => img.currentSrc);
      expect(first).toContain("-320-");
      expect(second).toContain("-128-");
      const cacheEntries = () =>
        page.evaluate(async () => {
          const cache = await caches.open("reader-device-art");
          return (await cache.keys()).map((request) => request.url).sort();
        });
      await expect.poll(cacheEntries).toEqual([first, crossing, second].sort());
      const assets = readdirSync(path.join(root, "assets"));
      const icons = [
        "/pwa-64x64.png",
        ...assets.filter((name) => /^readest-.*\.jpg$/.test(name)).map((name) => "/assets/" + name),
      ];
      expect(icons).toHaveLength(2);
      const art = assets
        .filter((name) =>
          /^(miniature-|pride-and-prejudice-|the-time-machine-|cover-).*\.webp$/.test(name),
        )
        .map((name) => "/assets/" + name);
      expect(art).toHaveLength(8);
      // The real shelf loaded these before takeover. A later synthetic request
      // would mask a missed controllerchange.
      const samples = art.filter((src) => /pride-and-prejudice-|the-time-machine-/.test(src));
      expect(samples).toHaveLength(2);
      await expect
        .poll(() =>
          page.evaluate(async () => {
            const cache = await caches.open("reader-illustrations");
            return (await cache.keys()).map((r) => new URL(r.url).pathname);
          }),
        )
        .toEqual(expect.arrayContaining(samples));
      await page.evaluate(
        async (urls) =>
          Promise.all(
            urls.map(async (src) => {
              const img = new Image();
              img.src = src;
              await img.decode();
            }),
          ),
        art,
      );
      await expect
        .poll(() =>
          page.evaluate(async () =>
            (await (await caches.open("reader-illustrations")).keys())
              .map((r) => new URL(r.url).pathname)
              .sort(),
          ),
        )
        .toEqual(art.sort());
      await page.close();

      // Removing the origin files also blocks worker fetches in WebKit.
      renameSync(root, offline);
      const fresh = await context.newPage();
      await fresh.goto("/");
      // The icons must work even when they were never displayed online.
      await fresh.evaluate(
        async (urls) =>
          Promise.all(
            urls.map(async (src) => {
              const img = new Image();
              img.src = src;
              await img.decode();
            }),
          ),
        [...icons, ...art],
      );
      const decoded = await fresh.evaluate(
        async (urls) =>
          Promise.all(
            urls.map(async (url) => {
              const img = new Image();
              img.src = url;
              await img.decode();
              return img.naturalWidth / img.naturalHeight;
            }),
          ),
        [first, crossing, second],
      );
      expect(decoded).toEqual([36, 36, 36]);
    } finally {
      if (existsSync(offline)) renameSync(offline, root);
      await browser.close();
    }
  });
}

for (const failure of ["worker", "wasm"] as const) {
  test(`WebKit imports a covered EPUB without the optional ${failure} and repairs it on reconnect`, async ({
    playwright,
  }) => {
    // WebKit needs a disk profile for IndexedDB blobs.
    const context = await playwright.webkit.launchPersistentContext("", {
      baseURL: origin,
      serviceWorkers: "allow",
    });
    const assets = path.join(root, "assets");
    const encoders = readdirSync(assets)
      .filter((name) =>
        failure === "worker"
          ? /^cover-encode\.worker-.*\.js$/.test(name)
          : /^webp_enc.*\.wasm$/.test(name),
      )
      .map((name) => path.join(assets, name));
    expect(encoders.length).toBeGreaterThan(0);
    try {
      const page = await context.newPage();
      await openControlled(page);
      for (const file of encoders) renameSync(file, file + ".offline");
      await importSampleBook(page);
      const state = () =>
        page.evaluate(async () => {
          const info = (await indexedDB.databases()).find((d) =>
            d.name?.startsWith("epub-reader-db-v2"),
          )!;
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open(info.name!);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const rows = (store: string) =>
            new Promise<unknown[]>((resolve, reject) => {
              const req = db.transaction(store).objectStore(store).getAll();
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => reject(req.error);
            });
          try {
            const books = (await rows("books")) as { cover?: { fileId: string } }[];
            const markers = (await rows("bookMaterializations")) as {
              deferredCoverPath?: string;
            }[];
            return [books.length, !!books[0]?.cover?.fileId, !!markers[0]?.deferredCoverPath];
          } finally {
            db.close();
          }
        });
      expect(await state()).toEqual([1, false, true]);
      for (const file of encoders) renameSync(file + ".offline", file);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(state, { timeout: 15_000 }).toEqual([1, true, false]);
    } finally {
      for (const file of encoders)
        if (existsSync(file + ".offline")) renameSync(file + ".offline", file);
      await context.close();
    }
  });
}

// Supply an old production client to exercise an actual release boundary.
// The test also runs on a normal build with an isolated manifest revision.
test("an offline library and its unsent book survive replacement of the worker", async ({
  page,
}) => {
  const previous = process.env.READER_PREVIOUS_CLIENT;
  if (previous) cpSync(previous, root, { recursive: true });
  await openControlled(page);
  const scripts = () =>
    page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
        .map((entry) => ({
          path: new URL(entry.name).pathname,
          bytes: (entry as PerformanceResourceTiming).decodedBodySize,
        })),
    );
  await importSampleBook(page);
  const book = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  await page.reload();
  await expect(book).toBeVisible();
  const before = await scripts();
  const snapshot = () =>
    page.evaluate(async () => {
      const info = (await indexedDB.databases()).find((item) =>
        item.name?.startsWith("epub-reader-db-v2"),
      );
      if (!info) throw new Error("Missing Reader library");
      const request = indexedDB.open(info.name!);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const names = ["books", "files", "_sync_outbox", "fileUploadOperations", "bookFiles"];
        const tx = db.transaction(names);
        return {
          info,
          stores: await Promise.all(
            names.map(
              (name) =>
                new Promise<unknown[]>((resolve, reject) => {
                  const store = tx.objectStore(name);
                  const read = name === "_sync_outbox" ? store.getAll() : store.getAllKeys();
                  read.onsuccess = () => resolve(read.result);
                  read.onerror = () => reject(read.error);
                }),
            ),
          ),
        };
      } finally {
        db.close();
      }
    });
  const original = await snapshot();
  // The previous client could switch during the first five seconds even after input.
  await page.waitForFunction(() => performance.now() > 5500);
  expect(original.stores[2]!.length).toBeGreaterThan(0);
  cpSync(getWorkerAssetsDir(process.cwd()), root, { recursive: true });
  // Change only the HTML marker. Keep every real chunk URL intact for the offline open.
  const label = publishVersion(false, false);
  await checkForUpdate(page);
  await expect
    .poll(
      () => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
      { timeout: 20000 },
    )
    .toBe(true);
  // A new cold launch applies the waiting update without a second open.
  await page.reload();
  await expect.poll(() => pageHas(page, label).catch(() => false), { timeout: 20000 }).toBe(true);
  // WebKit can serve the new HTML before the old controller releases the tab.
  // Wait for activation and completion of the resulting navigation.
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return (
      document.readyState === "complete" &&
      registration?.active?.state === "activated" &&
      !registration.waiting &&
      !registration.installing &&
      !!navigator.serviceWorker.controller
    );
  });
  await expect(book).toBeVisible();
  await book.click({ trial: true });
  const after = await scripts();
  console.log(
    "Library JS decoded bytes",
    before.reduce((sum, r) => sum + r.bytes, 0),
    after.reduce((sum, r) => sum + r.bytes, 0),
  );
  await test.info().attach("library-scripts", {
    body: JSON.stringify({ before, after }),
    contentType: "application/json",
  });
  expect(await snapshot()).toEqual(original);
  // WebKit's emulated offline mode also interrupts service worker responses.
  // Take the test server's directory away, including for worker requests.
  const offline = root + "-offline";
  renameSync(root, offline);
  try {
    await book.click();
    await waitForReaderReady(page);
  } finally {
    renameSync(offline, root);
  }
});

test("an update waits for Restart and then says Updated", async ({ page }) => {
  await openControlled(page);
  // The restart control lives in the Library. A new visitor with no books
  // sees the home page at the same URL.
  await importSampleBook(page);
  // A page that has just started switches at once; this one is in use.
  await page.waitForTimeout(5_500);
  await page.evaluate(() => {
    (window as unknown as { __before: boolean }).__before = true;
  });
  const label = publishVersion();
  const started = Date.now();
  const requests: { url: string; ms: number }[] = [];
  let inFlight = 0;
  let peak = 0;
  page.context().on("requestfinished", (request) => {
    if (request.url().includes("/assets/release-")) inFlight--;
  });
  page.context().on("request", (request) => {
    if (!request.url().includes("/assets/release-")) return;
    peak = Math.max(peak, ++inFlight);
    requests.push({
      url: new URL(request.url()).pathname,
      ms: Date.now() - started,
    });
  });
  await checkForUpdate(page);
  const restart = page.getByRole("button", { name: "Restart to update" });
  await expect(restart).toBeVisible({ timeout: 20_000 });
  const elapsed = Date.now() - started;
  await test.info().attach("update", {
    body: JSON.stringify({ elapsed, requests, peak }),
    contentType: "application/json",
  });
  console.log(
    "Update to restart (ms)",
    elapsed,
    "request starts",
    requests.map((r) => r.ms),
  );
  expect(requests).toHaveLength(20);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(16);
  // It waited: the same page, on the old version.
  expect(await page.evaluate(() => (window as unknown as { __before?: boolean }).__before)).toBe(
    true,
  );
  expect(await pageHas(page, label)).toBe(false);
  // The progress counts sw-precache.json, so each of its files is now in the
  // precache and the count reaches its total.
  expect(
    await page.evaluate(async () => {
      const scope = (await navigator.serviceWorker.getRegistration())!.scope;
      const entries = (await (await fetch("/sw-precache.json", { cache: "no-store" })).json()) as {
        url: string;
        revision: string | null;
      }[];
      const cache = await caches.open(`workbox-precache-v2-${scope}`);
      const stored = new Set((await cache.keys()).map((key) => key.url));
      return entries
        .filter((entry) => {
          const url = new URL(entry.url, scope);
          if (entry.revision) url.searchParams.set("__WB_REVISION__", entry.revision);
          return !stored.has(url.href);
        })
        .map((entry) => entry.url);
    }),
  ).toEqual([]);

  const reloaded = page.waitForEvent("load");
  await restart.click();
  await reloaded;
  await expect.poll(() => pageHas(page, label)).toBe(true);
  await expect(page.getByRole("button", { name: "Updated" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Updated" })).toBeHidden({
    timeout: 5_000,
  });
});

test("Restart from the phone Activity sheet applies once", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openControlled(page);
  await page.evaluate(() => {
    history.pushState(null, "", "/highlights");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  const menu = await openAccountMenu(page);
  await menu.getByRole("menuitem", { name: "Activity", exact: true }).click();
  const sheet = await waitForSheet(page, "Activity");
  const label = publishVersion();
  await checkForUpdate(page);
  const restart = sheet.locator("[data-activity-restart]");
  await expect(restart).toBeVisible({ timeout: 20000 });
  await restart.click();
  await expect.poll(() => pageHas(page, label).catch(() => false), { timeout: 10000 }).toBe(true);
});

test("a missing chunk leaves the previous version available offline", async ({ page, context }) => {
  await openControlled(page);
  const label = publishVersion(true);
  const failed = await page.evaluate(async () => {
    const registration = (await navigator.serviceWorker.getRegistration())!;
    const previous = registration.active;
    const result = new Promise<boolean>((resolve) => {
      registration.addEventListener(
        "updatefound",
        () => {
          const worker = registration.installing!;
          worker.addEventListener("statechange", () => {
            if (worker.state === "redundant" || worker.state === "installed")
              resolve(worker.state === "redundant" && previous === registration.active);
          });
        },
        { once: true },
      );
    });
    await registration.update();
    return result;
  });
  expect(failed).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#root")).not.toBeEmpty();
  expect(await pageHas(page, label)).toBe(false);
});
