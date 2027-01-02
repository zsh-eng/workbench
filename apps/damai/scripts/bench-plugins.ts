// From Workbench: bun run heavy bun apps/damai/scripts/bench-plugins.ts [dist] [runs]
// A new Chromium context per action. Block service workers to isolate demand
// loading from the offline cache install. Use disposable files and databases.
import { chromium, type Browser, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serveFolder } from "./folder";

const site = resolve(process.argv[2] ?? join(import.meta.dir, "../dist"));
const runs = Number(process.argv[3] ?? 3);
if (!Number.isSafeInteger(runs) || runs < 1 || !(await Bun.file(join(site, "index.html")).exists()))
  throw Error("Expected the built site and a positive sample count");

const open = (name: string, selector: string) => async (page: Page) => {
  await page.locator(`[data-path="${name}"]`).evaluate((el: HTMLElement) => el.click());
  await page.waitForFunction((s) => document.querySelector(s)?.getClientRects().length, selector);
};
const actions = {
  properties: open("Book.md", '[data-properties="inline"]'),
  math: open("Equation.md", ".katex"),
  diagram: open("Flow.md", '[aria-label="Mermaid diagram"] svg'),
  pdf: open("Page.pdf", '[aria-label^="PDF page"] canvas'),
  async formatter(page: Page) {
    await page.keyboard.press("Alt+Shift+f");
    await page.waitForFunction(() => document.querySelector(".cm-line")?.textContent === "# Alpha");
  },
  async zip(page: Page) {
    const download = page.waitForEvent("download");
    await page.keyboard.press("ControlOrMeta+Shift+e");
    const file = await download;
    if (!(await file.path()) || !file.suggestedFilename().endsWith(".zip"))
      throw Error("ZIP export failed");
  },
  async journal(page: Page) {
    await page.keyboard.press("ControlOrMeta+Shift+j");
    await page.waitForFunction(() => document.querySelector('[aria-label="Journal message"]'));
  },
  async syncSettings(page: Page) {
    await page.keyboard.press("ControlOrMeta+,");
    await page
      .getByRole("button", { name: "Sync and agents", exact: true })
      .evaluate((el: HTMLElement) => el.click());
    await page
      .getByRole("button", { name: "Workbench", exact: true })
      .evaluate((el: HTMLElement) => el.click());
    await page.waitForFunction(() =>
      [...document.querySelectorAll("button")].some((b) =>
        b.textContent?.includes("Sign in with Google"),
      ),
    );
  },
  async managedSave(page: Page) {
    await page.keyboard.insertText("Synthetic save");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(async () => {
      const name = (await indexedDB.databases()).find((item) =>
        item.name?.startsWith("damai.v1."),
      )?.name;
      if (!name) return false;
      return new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const rows = db.transaction("entries").objectStore("entries").getAll();
          db.close();
          rows.onsuccess = () =>
            resolve(
              rows.result.some(
                ({ entry }) => entry.text.includes("Synthetic save") && entry.snapshot,
              ),
            );
          rows.onerror = () => reject(rows.error);
        };
      });
    });
  },
};
type Feature = keyof typeof actions;
async function sample(browser: Browser, feature: Feature, pdf: Buffer) {
  const managed = feature === "managedSave" || feature === "syncSettings";
  const root = mkdtempSync(join(tmpdir(), "damai-feature-"));
  writeFileSync(join(root, "Alpha.md"), "#   Alpha\n\nAn ordinary note.\n");
  if (!managed) {
    writeFileSync(join(root, "Book.md"), "---\nauthor: Sample\n---\n\nA book.");
    writeFileSync(join(root, "Equation.md"), "# Algebra\n\nA value of $x^2$.");
    writeFileSync(join(root, "Flow.md"), "# Flow\n\n```mermaid\ngraph TD\n  Rain --> Tide\n```");
    writeFileSync(join(root, "Page.pdf"), pdf);
    // Damai opens the most recently updated note.
    const latest = new Date(Date.now() + 1000);
    utimesSync(join(root, "Alpha.md"), latest, latest);
  }
  const folder = serveFolder({ root, staticRoot: site, port: 0 });
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    development: false,
    fetch(request) {
      const path = new URL(request.url).pathname;
      return new Response(Bun.file(join(site, path === "/" ? "index.html" : path)));
    },
  });
  const url = managed ? web.url.href : folder.launchURL;
  const page = await browser.newPage({ serviceWorkers: "block" });
  const context = page.context();
  const errors: string[] = [];
  const files = new Map<string, number>();
  let startBytes = 0;
  const bytes = () => [...files.values()].reduce((sum, size) => sum + size, 0);
  try {
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    await context.route("**/*", (route) => {
      const target = new URL(route.request().url());
      if (target.origin === new URL(url).origin) return route.continue();
      errors.push("Unexpected connection " + target.origin);
      return route.abort();
    });
    // Count each distinct built asset once, including requests made inside
    // workers. Exclude vault RPC payloads, HTTP headers and document data.
    context.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (!response.ok() || pathname.startsWith("/api/")) return;
      const name = pathname === "/" ? "index.html" : pathname.slice(1);
      files.set(name, Bun.file(join(site, name)).size);
    });
    const cdp = await context.newCDPSession(page);
    async function heap() {
      await cdp.send("HeapProfiler.collectGarbage");
      return (await cdp.send("Runtime.getHeapUsage")).usedSize;
    }
    const start = performance.now();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    if (managed) {
      await page.locator("[data-pane] h1").waitFor();
      await page.keyboard.press("ControlOrMeta+n");
      await page.getByRole("textbox", { name: "New note" }).fill("Benchmark");
      await page.keyboard.press("Enter");
    }
    await page.waitForFunction(
      () => document.querySelector(".cm-content")?.getClientRects().length,
    );
    const startMs = Math.round(performance.now() - start);
    if (!managed && !(await page.locator(".cm-content").first().textContent())?.includes("Alpha"))
      throw Error("Expected the plain Markdown fixture at startup");
    await page.locator(".cm-content").first().focus();
    await Bun.sleep(500);
    const startHeap = await heap();
    startBytes = bytes();
    const before = files.size;
    const trigger = performance.now();
    await actions[feature](page);
    const firstUseMs = Math.round(performance.now() - trigger);
    await Bun.sleep(200);
    const heapDelta = (await heap()) - startHeap;
    if (errors.length) throw Error(errors.join("\n"));
    return {
      startMs,
      startBytes,
      startHeap,
      firstUseMs,
      addedBytes: bytes() - startBytes,
      heapDelta,
      plugins: await page.evaluate(() =>
        performance
          .getEntriesByType("measure")
          .filter((e) => e.name.startsWith("damai.plugin."))
          .map((e) => ({ id: e.name.slice(13), ms: Math.round(e.duration) })),
      ),
      startup: [...files.keys()].slice(0, before),
      loaded: [...files.keys()].slice(before),
    };
  } catch (error) {
    console.error(
      feature,
      errors,
      [...files.keys()],
      (await page.locator("body").innerText()).slice(0, 450),
    );
    throw error;
  } finally {
    await context.close();
    await web.stop(true);
    await folder.stop();
    rmSync(root, { recursive: true, force: true });
  }
}
const browser = await chromium.launch();
try {
  const blank = await browser.newPage();
  await blank.setContent("<h1>Sample</h1>");
  const pdf = await blank.pdf();
  await blank.context().close();
  const results: (Omit<Awaited<ReturnType<typeof sample>>, "startup" | "loaded"> & {
    round: number;
    feature: Feature;
    startup: number;
    loaded: number;
  })[] = [];
  const traces: string[][] = [];
  function trace(files: string[]) {
    const key = files.sort().join("\n");
    const index = traces.findIndex((trace) => trace.join("\n") === key);
    return index < 0 ? traces.push(files) - 1 : index;
  }
  for (let round = 0; round < runs; round++) {
    for (const feature of Object.keys(actions) as Feature[]) {
      const row = await sample(browser, feature, pdf);
      console.error(feature, row.startMs, row.startBytes, row.firstUseMs, row.addedBytes);
      results.push({
        round,
        feature,
        ...row,
        startup: trace(row.startup),
        loaded: trace(row.loaded),
      });
    }
  }
  function median(values: number[]) {
    const ordered = values.sort((a, b) => a - b);
    return (
      (ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2
    );
  }
  const medians = Object.keys(actions).map((feature) => {
    const samples = results.filter((r) => r.feature === feature);
    return {
      feature,
      firstUseMs: median(samples.map((r) => r.firstUseMs)),
      addedBytes: median(samples.map((r) => r.addedBytes)),
      heapDelta: median(samples.map((r) => r.heapDelta)),
    };
  });
  console.log(
    JSON.stringify(
      {
        chromium: browser.version(),
        cpu: cpus()[0].model,
        runs,
        method:
          "Fresh contexts with service workers blocked. Startup to editor, then sample after 500 ms idle. Unique uncompressed static assets including workers. Main JS heap after GC, excluding workers and WASM. Startup and loaded trace indexes are zero-based. Sync settings opens Workbench without authenticating.",
        medians,
        traces,
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
