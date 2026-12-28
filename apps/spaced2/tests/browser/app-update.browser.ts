import { getWorkerAssetsDir } from "@cloudflare/build-output-utils";
// The app update waits for a safe moment, on the production service worker.
// Run after `bun run build`: `bun run test:update`. The test serves a copy of
// the packaged client and publishes new versions into it, so the worker finds a real update.
import { precacheKey, type PrecacheEntry } from "@workbench/background-activity/service-worker";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { chromium, type Browser, type Page } from "playwright";
import seed from "../kit/markdown-cards";

const port = Number(process.env.SPACED_UPDATE_PORT ?? 5250);
const origin = `http://127.0.0.1:${port}`;
let root = "";
let server: ReturnType<typeof Bun.serve> | undefined;
let browser: Browser;
let page: Page;
let version = 1;

/** Resolves once `check` is true; fails after `timeout`. */
async function until(check: () => Promise<boolean>, timeout = 5_000) {
  for (const start = Date.now(); !(await check()); await Bun.sleep(100))
    if (Date.now() - start > timeout) throw new Error("Timed out");
}

const md5 = (text: string) => createHash("md5").update(text).digest("hex");

/** A new version: index.html changes, so its precache revision does too. */
function publishVersion(): string {
  version += 1;
  const label = `version ${version}`;
  const indexPath = path.join(root, "index.html");
  const before = readFileSync(indexPath, "utf8");
  const after = before.replace("</body>", `<!-- ${label} --></body>`);
  writeFileSync(indexPath, after);
  for (const file of ["sw.js", "sw-precache.json"]) {
    const target = path.join(root, file);
    const text = readFileSync(target, "utf8");
    expect(text).toContain(md5(before));
    writeFileSync(target, text.replaceAll(md5(before), md5(after)));
  }
  return label;
}

beforeAll(async () => {
  const dist = getWorkerAssetsDir(path.resolve(import.meta.dir, "../.."));
  if (!existsSync(path.join(dist, "sw.js"))) throw new Error("Build first: bun run build");
  root = mkdtempSync(path.join(tmpdir(), "spaced-update-"));
  cpSync(dist, root, { recursive: true });
  // Cloudflare's static assets: a file, else the app for a page.
  server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch(request) {
      const file = path.join(root, new URL(request.url).pathname);
      if (existsSync(file) && statSync(file).isFile()) return new Response(Bun.file(file));
      return new Response(Bun.file(path.join(root, "index.html")), {
        headers: { "Content-Type": "text/html" },
      });
    },
  });
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  // Signed out: no request reaches a real server.
  await context.route("https://api.zsheng.app/**", (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  page = await context.newPage();
  await page.goto(`${origin}/create`);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await server?.stop(true);
  if (root) rmSync(root, { recursive: true, force: true });
});

async function checkForUpdate() {
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });
  await page.waitForFunction(
    async () => !!(await navigator.serviceWorker.getRegistration())?.waiting,
    undefined,
    { timeout: 20_000 },
  );
}

/** Hides the page, moves the clock on by `ms`, and shows it again. */
async function awayFor(ms: number) {
  await page.evaluate((ms) => {
    const set = (hidden: boolean) => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => hidden,
      });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (hidden ? "hidden" : "visible"),
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    set(true);
    const now = Date.now.bind(Date);
    Date.now = () => now() + ms;
    window.setTimeout(() => set(false), 50);
  }, ms);
  await page.waitForTimeout(100);
}

/** The page is that version. False while it reloads. */
const pageHas = (label: string) =>
  page
    .evaluate((text) => document.documentElement.outerHTML.includes(text), label)
    .catch(() => false);
const marked = () => page.evaluate(() => (window as { __before?: boolean }).__before === true);
const restart = () => page.getByRole("button", { name: "Restart to update" });

test("an update waits while you review, then applies when you come back", async () => {
  for (const front of ["Capital of France?", "Capital of Spain?"]) {
    await page.getByPlaceholder("Enter the question").fill(front);
    await page.getByPlaceholder("Enter the answer").fill("A city");
    await page.getByRole("button", { name: /^Create/ }).click();
    await until(
      async () => (await page.getByPlaceholder("Enter the question").inputValue()) === "",
    );
  }
  await page.getByRole("link", { name: "Review" }).click();
  const good = page.getByRole("button", { name: "Good", exact: true });
  await good.waitFor();
  await page.evaluate(() => {
    (window as { __before?: boolean }).__before = true;
  });

  const label = publishVersion();
  await checkForUpdate();
  // Mid-review: no pill, no reload, even after a long time away.
  await awayFor(10 * 60_000);
  await page.waitForTimeout(1_500);
  expect(await marked()).toBe(true);
  expect(await pageHas(label)).toBe(false);
  expect(await restart().count()).toBe(0);

  // The review ends. The update shows, and waits for the next moment.
  for (let card = 0; card < 4 && (await good.isVisible()); card++) {
    await good.click();
    await page.waitForTimeout(300);
  }
  await page.getByText("You're done for now!").waitFor();
  await restart().waitFor();
  expect(await marked()).toBe(true);

  const reloaded = page.waitForEvent("load");
  await awayFor(3 * 60_000);
  await reloaded;
  await until(() => pageHas(label));
  await page.getByText("Updated", { exact: true }).waitFor();
}, 60_000);

test("a tap on Restart applies it at once", async () => {
  await page.getByRole("link", { name: "Decks" }).click();
  await page.evaluate(() => {
    (window as { __before?: boolean }).__before = true;
  });
  const label = publishVersion();
  await checkForUpdate();
  await restart().waitFor();
  // Moving between pages is not a moment to switch.
  await page.getByRole("link", { name: "Saved" }).click();
  await page.waitForTimeout(500);
  expect(await marked()).toBe(true);

  const reloaded = page.waitForEvent("load");
  await restart().click();
  await reloaded;
  await until(() => pageHas(label));
  expect(new URL(page.url()).pathname).toBe("/saved");
  await page.getByText("Updated", { exact: true }).waitFor();
}, 60_000);

// Increase SPACED_UPDATE_LAUNCHES to stress repeated controller changes.
test("a waiting update applies at the next launch", async () => {
  for (let i = 0; i < Number(process.env.SPACED_UPDATE_LAUNCHES ?? 1); i++) {
    await launchWithUpdate();
  }
}, 180_000);

async function launchWithUpdate() {
  await page.getByRole("link", { name: "Decks" }).click();
  const label = publishVersion();
  await checkForUpdate();
  await page.reload();
  await until(() => pageHas(label), 10_000).catch(async (error) => {
    console.error(
      "Launch state",
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        return {
          url: location.pathname,
          text: document.body.innerText.slice(0, 160),
          state: document.readyState,
          active: reg?.active?.state,
          waiting: reg?.waiting?.state,
          controller: navigator.serviceWorker.controller?.state,
          resources: performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname),
        };
      }),
    );
    throw error;
  });
  await page.waitForLoadState("load");
}

test("an interrupted restart retries once and a late takeover preserves edits", async () => {
  await page.goto(origin + "/create");
  const front = page.getByPlaceholder("Enter the question");
  await front.waitFor();
  await front.click();
  const label = publishVersion();
  await checkForUpdate();
  await page.evaluate(async () => {
    const worker = (await navigator.serviceWorker.ready).waiting!;
    const post = worker.postMessage.bind(worker);
    let sends = 0;
    worker.postMessage = (message: unknown) => {
      if (++sends === 2) document.addEventListener("deliver", () => post(message), { once: true });
      document.documentElement.dataset.sends = String(sends);
    };
  });
  await restart().click();
  await page.waitForFunction(() => document.documentElement.dataset.sends === "2", undefined, {
    timeout: 5000,
  });
  await front.pressSequentially("Keep my draft");
  await page.evaluate(() => document.dispatchEvent(new Event("deliver")));
  await page.waitForFunction(async () => !(await navigator.serviceWorker.ready).waiting);
  await restart().waitFor({ timeout: 5000 });
  expect(await front.inputValue()).toBe("Keep my draft");
  expect(await pageHas(label)).toBe(false);
  await restart().click();
  await until(() => pageHas(label));
}, 30_000);

test("the installed files match the report and a fresh page opens offline", async () => {
  const report: PrecacheEntry[] = JSON.parse(
    readFileSync(path.join(root, "sw-precache.json"), "utf8"),
  );
  const urls = await page.evaluate(async () => {
    const { scope } = await navigator.serviceWorker.ready;
    const cache = await caches.open(`workbox-precache-v2-${scope}`);
    return (await cache.keys()).map((request) => request.url);
  });
  expect(report.some(({ url }) => url.includes("ElementsRoutes-"))).toBe(false);
  for (const file of ["clock", "cards", "plant", "stats.worker"])
    expect(report.some(({ url }) => url.startsWith("assets/" + file + "-"))).toBe(true);
  // Any cached script importing the entry would inherit the hash of
  // every lazy screen, even if the only change is a label in Import.
  const entry = report.find(({ url }) => /^assets\/index-.*\.js$/.test(url));
  expect(entry).toBeDefined();
  const scripts = report.filter(({ url }) => url.endsWith(".js") && url !== entry!.url);
  const reverseImports = scripts.filter(({ url }) =>
    readFileSync(path.join(root, url), "utf8").includes(path.basename(entry!.url)),
  );
  expect(reverseImports.map(({ url }) => url)).toEqual([]);
  expect(urls.sort()).toEqual(report.map((entry) => precacheKey(entry, origin)).sort());
  const context = page.context();
  await context.setOffline(true);
  const offline = await context.newPage();
  try {
    await offline.goto(`${origin}/create`);
    await offline.getByPlaceholder("Enter the question").waitFor({ timeout: 5000 });
    await offline.goto(origin + "/stats");
    await offline.locator(".st-total strong").waitFor({ timeout: 5000 });
    await offline.waitForFunction(
      () => {
        const icons = [...document.querySelectorAll<HTMLImageElement>(".st-icon img")];
        return icons.length === 3 && icons.every((i) => i.complete && i.naturalWidth > 0);
      },
      undefined,
      { timeout: 5000 },
    );
  } finally {
    await offline.close();
    await context.setOffline(false);
  }
}, 15_000);

test("Review defers other screens and can open the palette and editor offline", async () => {
  const context = page.context();
  const offline = await context.newPage();
  offline.setDefaultTimeout(5000);
  try {
    await context.setOffline(true);
    await offline.goto(`${origin}/create`);
    const front = offline.getByPlaceholder("Enter the question");
    const question = "Offline review example";
    await front.fill(question);
    await offline.getByPlaceholder("Enter the answer").fill("Offline answer");
    await offline.getByRole("button", { name: /^Create/ }).click();
    await until(async () => (await front.inputValue()) === "");

    // Full navigation drops Create's module cache. Measure page requests,
    // independent of the installer's background precache requests.
    await offline.goto(`${origin}/`);
    await offline.getByText(question, { exact: true }).first().waitFor();
    const initial = await offline.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((entry) => new URL(entry.name).pathname)
        .filter((url) => url.startsWith("/assets/") && /\.(js|css)$/.test(url)),
    );
    expect(initial.some((url) => url.includes("/index-"))).toBe(true);
    expect(
      initial.filter((url) =>
        /Route-|library-|command-bar-|edit-flashcard-session-|login-button-|time-bar-chart-|charts-/.test(
          url,
        ),
      ),
    ).toEqual([]);
    const bytes = [...new Set(initial)].reduce(
      (sum, url) => sum + gzipSync(readFileSync(path.join(root, url))).length,
      0,
    );
    // Include the Markdown worker for an actual review. The former eager
    // build fetched 396 kB gzip to display this text-only card.
    expect(initial.some((url) => url.includes("/render.worker-"))).toBe(true);
    expect(bytes).toBeLessThan(310_000);
    await offline.keyboard.press("Control+k");
    await offline.getByPlaceholder("Type a command or search...").waitFor();
    await offline.getByText("Edit", { exact: true }).click();
    await front.waitFor();
    expect(await front.inputValue()).toBe(question);
    await offline.goto(`${origin}/import`);
    await offline.getByRole("heading", { name: "Import Flashcards" }).waitFor();
  } finally {
    await offline.close();
    await context.setOffline(false);
  }
}, 30_000);

test("typing during a slow palette load cannot grade a card and missing chunks do not blank Review", async () => {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const tab = await context.newPage();
  tab.setDefaultTimeout(5000);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await seed({ page: tab, context, baseURL: origin });
    await tab.route("**/command-bar-*.js", async (route) => {
      await waiting;
      await route.continue();
    });
    await tab.route("**/edit-flashcard-session-*.js", (route) => route.abort());
    await tab.route("**/library-*.js", (route) => route.abort());
    await tab.goto(origin);
    const card = tab.locator("main article").filter({ hasText: /#\d+/ }).first();
    await card.waitFor();
    const selected = await card.innerText();
    await tab.keyboard.press("Control+k");
    await tab.getByLabel("Search commands").waitFor();
    await tab.keyboard.press("1");
    release();
    const search = tab.getByPlaceholder("Type a command or search...");
    await search.waitFor();
    expect(await search.inputValue()).toBe("1");
    expect(await card.innerText()).toBe(selected);
    await search.fill("Edit");
    await tab.getByText("Edit", { exact: true }).click();
    await tab.getByText("Could not open this dialog").waitFor();
    await tab.keyboard.press("Escape");
    expect(await card.innerText()).toBe(selected);
    await tab.getByRole("link", { name: "Saved" }).click();
    await tab.getByRole("button", { name: "Reload Spaced" }).waitFor();
    await tab.getByRole("link", { name: "Review" }).click();
    await card.waitFor();
    expect(await card.innerText()).toBe(selected);
  } finally {
    release();
    await context.close();
  }
}, 30_000);

// Only the packaged app uses shared profiles by default. Exercise the real
// profile reload between a guest page and the selected account's first /me.
test("a selected profile waits for its first identity check before declaring an empty library", async () => {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const release = Promise.withResolvers<void>();
  let checks = 0;
  await context.route("https://api.zsheng.app/**", async (route) => {
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
    };
    if (route.request().url().endsWith("/me")) {
      if (++checks === 1) return route.fulfill({ headers, json: { userId: "restore-test" } });
      if (checks === 2) {
        await release.promise;
        return route.fulfill({ headers, status: 503, json: {} });
      }
    }
    return route.fulfill({ headers, status: 401, json: {} });
  });
  try {
    const tab = await context.newPage();
    await tab.goto(origin);
    await tab.locator('[data-restore-frame="review"]').waitFor({ timeout: 5000 });
    await until(async () => checks === 2);
    expect(await tab.getByText("No cards created yet").count()).toBe(0);
    release.resolve();
    await tab.getByText("No cards on this device").waitFor({ timeout: 5000 });
    expect(await tab.getByText("No cards created yet").count()).toBe(0);
    await tab.reload();
    await tab.getByText("No cards created yet").waitFor({ timeout: 5000 });
    await until(async () => checks >= 3);
    expect(await tab.locator("[data-restore-frame]").count()).toBe(0);
  } finally {
    release.resolve();
    await context.close();
  }
}, 20_000);
