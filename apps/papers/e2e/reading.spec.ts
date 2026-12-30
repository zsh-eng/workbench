import { test, expect, webkit, type Page } from "@playwright/test";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { article, samplePDF } from "./sample";
import { empty, newRow } from "../src/model";
import { pack } from "../src/archive";
import { preamble } from "../src/projection";
import { stage } from "../src/files";

const control = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const markdown = { name: "Computing.md", mimeType: "text/markdown", buffer: Buffer.from(article) };
const pdf = { name: "Observations.pdf", mimeType: "application/pdf", buffer: samplePDF() };
async function add(page: Page, file = markdown) {
  await page.locator("#file-input").setInputFiles(file);
  await expect(page.locator(".paper-item")).toHaveCount(1);
}
async function ready(page: Page, url = "/") {
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}
async function highlight(page: Page) {
  const rect = await page
    .locator(".textLayer span")
    .filter({ hasText: "An original selection" })
    .first()
    .boundingBox();
  if (!rect) throw Error("No text layer for PDF selection");
  await page.mouse.move(rect.x + 2, rect.y + rect.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.9, rect.y + rect.height * 2, { steps: 16 });
  await page.mouse.up();
  await control(page, "Green highlight").click();
  await expect(page.locator(".sheet[data-page='1'] .pen-mark")).toHaveCount(1);
}
test("PDF, highlight, search, zoom, area and offline resume use the actual packaged worker", async ({
  page,
  context,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (e) => errors.push(e));
  await ready(page);
  await add(page, pdf);
  await context.setOffline(true);
  await page.reload();
  const workers: string[] = [];
  page.on("worker", (worker) => workers.push(worker.url()));
  await page.locator(".paper-link").click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  // Both bundles have to be in the installed app. Otherwise PDF.js can
  // silently fall back to painting a large page on the UI thread.
  expect(workers.some((url) => url.includes("pdf.worker.min-"))).toBe(true);
  expect(workers.some((url) => url.includes("pdf.renderer.min-"))).toBe(true);
  await expect(page.locator(".sheet")).toHaveCount(2);
  await highlight(page);
  await control(page, "Zoom in").click();
  await expect(page.locator(".scale")).toHaveText("120%");
  await expect(page.locator(".pen-mark > div").first()).toBeVisible();
  await control(page, "Select an area").click();
  const target = await page.locator(".area-tool").first().boundingBox();
  await page.mouse.move(target!.x + 120, target!.y + 340);
  await page.mouse.down();
  await page.mouse.move(target!.x + 360, target!.y + 430, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(".area-preview")).toBeVisible();
  await control(page, "Blue highlight").click();
  await expect(page.locator(".area-preview")).toHaveCount(0);
  await expect(page.locator(".saved-ink rect").first()).toBeVisible();
  await control(page, "Highlights and notes").click();
  await expect(page.locator(".rail-entry")).toHaveCount(2);
  const crop = page.locator(".area-preview-image img");
  await expect(crop).toBeVisible();
  const pixel = await crop.evaluate(async (node: HTMLImageElement) => {
    await node.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(node, 0, 0, 100, 100);
    return [...ctx.getImageData(50, 50, 1, 1).data];
  });
  expect(pixel[1]).toBeGreaterThan(pixel[0] + 65);
  expect(pixel[1]).toBeGreaterThan(pixel[2] + 45);
  await expect(page.locator(".rail-scroll")).toContainText("An original selection");
  await control(page, "Close panel").click();
  await control(page, "Find in paper").click();
  await page.locator(".reader-find input").fill("reading room");
  await expect(page.locator(".reader-find span")).toHaveText("1 / 14");
  await control(page, "Next result").click();
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("2");
  await control(page, "Close find").click();
  await page.getByLabel("Page", { exact: true }).fill("10");
  await page.keyboard.press("Enter");
  await expect(page.locator(".sheet[data-page='10'] canvas:not(.pdf-detail)")).toBeVisible();
  await expect(page.locator(".sheet[data-page='1']")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.locator(".paper-link").click();
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("10");
  await control(page, "Highlights and notes").click();
  await page.locator(".jump").filter({ hasText: "An original selection" }).click();
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("1");
  await expect(page.locator(".pen-mark > div").first()).toBeVisible();
  expect(errors).toEqual([]);
});
test("article highlights and comments survive a portable backup and clean-browser restore", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await ready(page);
  await add(page);
  await page.locator(".paper-link").click();
  await expect(page.locator(".prose .katex")).toBeVisible();
  await expect(page.locator(".article h1")).toHaveCount(1);
  await expect(page.locator(".prose h1")).toHaveText("Computing in context");
  await page
    .locator(".prose p")
    .first()
    .evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const s = getSelection()!;
      s.removeAllRanges();
      s.addRange(r);
    });
  await control(page, "Comment").click();
  await page.getByRole("textbox", { name: "Comment" }).fill("Keep this for later");
  await control(page, "Save").click();
  await expect(page.locator(".prose mark")).toHaveCount(1);
  const felt = page.locator(".article-ink .text-pen-ink").first();
  await expect(felt).toHaveCSS("clip-path", /^path\(/);
  await expect(felt).toHaveCSS("background-image", /linear-gradient/);
  await expect(page.locator(".prose mark")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const registered = () =>
    page.evaluate(() => {
      const word = document.querySelector(".prose mark")!.getClientRects()[0];
      const stroke = document.querySelector(".article-ink .text-pen-ink")!.getBoundingClientRect();
      return Math.abs(stroke.top - word.top) < 9 && Math.abs(stroke.left - word.left) < 9;
    });
  await expect.poll(registered).toBe(true);
  await control(page, "Zoom in").click();
  await expect.poll(registered).toBe(true);
  await control(page, "Highlights and notes").click();
  await expect(page.locator(".note-comment")).toHaveText("Keep this for later");
  await control(page, "New note").click();
  await page.getByRole("textbox", { name: "Note", exact: true }).fill("Independent note");
  await control(page, "Save note").click();
  await page.getByRole("link", { name: "Back to library" }).click();
  await control(page, "Library settings").click();
  const download = page.waitForEvent("download");
  await control(page, "Export library").click();
  const archive = testInfo.outputPath("copy.papers");
  await (await download).saveAs(archive);
  const clean = await browser.newContext({ baseURL });
  try {
    const other = await clean.newPage();
    await ready(other);
    await other.locator("#file-input").setInputFiles(archive);
    await expect(other.locator(".paper-item")).toHaveCount(1);
    await other.getByRole("link", { name: "Highlights & notes" }).click();
    await expect(other.locator(".history-entry")).toHaveCount(2);
    await other.locator(".history-entry").filter({ hasText: "Keep this for later" }).click();
    await expect(other.locator(".prose mark")).toContainText("A short introduction");
    await expect(other.locator(".focused")).toContainText("Keep this for later");
    await expect(other.locator(".rail-entry").filter({ hasText: "Independent note" })).toHaveCount(
      1,
    );
  } finally {
    await clean.close();
  }
});
test("untrusted HTML is inert and cannot send network requests", async ({ page }) => {
  const requests: string[] = [];
  await page.route("https://example.invalid/**", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await ready(page);
  const content =
    '<p>Safe text here</p><script>window.compromised=true</script><img src="https://example.invalid/track" onerror="window.compromised=true"><iframe src="https://example.invalid/"></iframe><a href="javascript:alert(1)">bad</a><style>@import "https://example.invalid/font"</style><svg><image href="https://example.invalid/pic"/></svg>';
  await add(page, { name: "article.html", mimeType: "text/html", buffer: Buffer.from(content) });
  await page.locator(".paper-link").click();
  await expect(page.locator(".prose p")).toHaveText("Safe text here");
  await expect(
    page.locator(".prose script,.prose img,.prose iframe,.prose style,.prose a[href],.prose svg"),
  ).toHaveCount(0);
  expect(await page.evaluate(() => "compromised" in window)).toBe(false);
  expect(requests).toEqual([]);
});
test("a folder can be renamed, searched, archived and restored without losing metadata", async ({
  page,
}) => {
  await ready(page);
  await control(page, "New folder").click();
  await page.getByLabel("Name", { exact: true }).fill("Books");
  await page.locator("dialog").getByRole("button", { name: "Create folder" }).click();
  await page.getByRole("link", { name: "Books" }).click();
  await add(page);
  await control(page, "Actions for Computing in context").click();
  await control(page, "Edit details").click();
  await page.getByLabel("Authors").fill("A. Smith; B. Reader");
  await page.getByLabel("Cover title").fill("Context");
  await control(page, "Save changes").click();
  await expect(page.locator(".paper-item .cover-title")).toHaveText("Context");
  await page.keyboard.press("Meta+k");
  await page.locator(".search-field input").fill("Smith");
  await expect(page.locator(".paper-link")).toHaveCount(1);
  await control(page, "Actions for Computing in context").click();
  await control(page, "Archive").click();
  await expect(page.locator(".paper-link")).toHaveCount(0);
  await page.getByRole("link", { name: "Archive" }).click();
  await control(page, "Actions for Computing in context").click();
  await control(page, "Restore").click();
  await page.getByRole("link", { name: "Books" }).click();
  await control(page, "List view").click();
  await expect(page.locator(".list-title")).toContainText("Computing in context");
  await control(page, "Folder options").click();
  await control(page, "Edit folder").click();
  await page.getByLabel("Name", { exact: true }).fill("Renamed");
  await control(page, "Save changes").click();
  await expect(page.getByRole("heading", { name: "Renamed" })).toBeVisible();
});
// Playwright's WebKit offline emulation denies even cached service worker
// responses. Close the origin itself, including any keep-alive connections.
async function disconnectableOrigin(baseURL: string) {
  const origin = new URL(baseURL);
  const proxy = createServer((req, res) => {
    // Cloudflare serves the shell at / and redirects /index.html.
    if (req.url?.split("?")[0] === "/index.html") {
      res.writeHead(308, { Location: "/" }).end();
      return;
    }
    request({ hostname: origin.hostname, port: origin.port, path: req.url }, (response) => {
      res.writeHead(response.statusCode ?? 502, {
        ...response.headers,
        "cache-control": "no-store",
      });
      response.pipe(res);
    })
      .on("error", () => res.writeHead(502).end())
      .end();
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const address = proxy.address();
  if (!address || typeof address === "string") throw Error("No test origin");
  return {
    url: "http://127.0.0.1:" + address.port,
    close() {
      if (proxy.listening) proxy.close();
      proxy.closeAllConnections();
    },
  };
}

test("offline setup checks stored modules and keeps API responses out of the asset store", async ({
  page,
  context,
  baseURL,
}) => {
  const origin = await disconnectableOrigin(baseURL!);
  try {
    // This browser accepted a cache write but could never return it.
    await page.addInitScript(() => {
      Cache.prototype.match = async () => undefined;
    });
    await ready(page, origin.url);
    await control(page, "Library settings").click();
    await expect(page.getByText("App ready offline", { exact: false })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
      .toContain("?indexed");
    await context.setOffline(true);
    await page.reload();
    await control(page, "Library settings").click();
    await expect(page.getByText("App ready offline", { exact: false })).toBeVisible();
    const result = await page.evaluate(async () => {
      const status = async (url: string) =>
        fetch(url).then(
          (r) => r.status,
          () => 0,
        );
      return Promise.all(
        ["/index.html", "/manifest.webmanifest", "/api/session", "/my.pdf"].map(status),
      );
    });
    expect(result).toEqual([200, 200, 0, 0]);
  } finally {
    origin.close();
  }
});

test("an activated worker alone cannot promise offline availability", async ({ page, context }) => {
  await ready(page);
  await control(page, "Library settings").click();
  await expect(page.getByText("App ready offline", { exact: false })).toBeVisible();
  await page.evaluate(async () => {
    const name = (await caches.keys()).find((n) => n.startsWith("workbox-precache"))!;
    const cache = await caches.open(name);
    const editor = (await cache.keys()).find(
      (r) => r.url.includes("/Desk-") && r.url.includes(".js"),
    )!;
    if (!editor || !(await cache.delete(editor))) throw Error("No cached editor");
  });
  await context.setOffline(true);
  await page.reload();
  await control(page, "Library settings").click();
  await expect(page.getByText("App files unavailable offline.", { exact: false })).toBeVisible();
  // Returning online re-installs the incomplete version. In a second tab an
  // in-progress note must survive the first tab's explicit update.
  await context.setOffline(false);
  await page.reload();
  await control(page, "Library settings").click();
  await expect(control(page, "Update Papers")).toBeVisible();
  const other = await context.newPage();
  await ready(other);
  await add(other);
  await other.locator(".paper-link").click();
  await expect(other.locator(".prose p").first()).toBeVisible();
  await other.keyboard.press("Shift+n");
  const field = other.getByRole("textbox", { name: "Note", exact: true });
  await expect(field).toBeVisible();
  await field.fill("An open draft survives a second tab updating");
  await control(page, "Update Papers").click();
  await expect
    .poll(() => other.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
    .toContain("repair");
  await expect(control(page, "Library settings")).toBeVisible();
  await expect(field).toContainText("An open draft survives");
  await context.setOffline(true);
  await control(other, "Paper menu").click();
  await control(other, "Library settings").click();
  await expect(control(other, "Update Papers")).toBeDisabled();
  await expect(other.getByText("Finish your note before updating Papers.")).toBeVisible();
  await other.keyboard.press("Escape");
  await field.focus();
  await other.keyboard.press("ControlOrMeta+Enter");
  await expect(other.locator(".rail-entry")).toContainText("An open draft survives");
  await other.close();
  await page.reload();
  await control(page, "Library settings").click();
  await expect(page.getByText("App ready offline", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+n");
  await expect(page.getByRole("textbox", { name: "Note", exact: true })).toBeVisible();
});

test("phone WebKit keeps local blobs after reload and reflows on a narrow screen", async ({
  baseURL,
}, info) => {
  const origin = await disconnectableOrigin(baseURL!);
  const ctx = await webkit.launchPersistentContext(join(info.outputDir, "webkit"), {
    baseURL: origin.url,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await ready(page);
    await add(page, pdf);
    await page.reload();
    await page.locator(".paper-link").tap();
    await expect(page.locator(".prose")).toContainText("An original selection");
    await control(page, "PDF").tap();
    await expect(page.locator(".sheet canvas").first()).toBeVisible();
    origin.close();
    await control(page, "Highlights and notes").tap();
    await control(page, "New note").tap();
    await page.getByLabel("Note", { exact: true }).tap();
    await page.keyboard.insertText(
      "Touch note $x^2$\n\n```mermaid\nflowchart LR\nA --> B\n```\n\nA second line.",
    );
    await control(page, "Editor options").tap();
    await control(page, "Preview note").tap();
    await expect(page.locator(".writing-preview .katex")).toHaveCount(1);
    await expect(page.locator(".writing-preview .note-diagram svg").first()).toBeVisible();
    await control(page, "Save note").tap();
    await expect(page.locator(".rail-entry")).toContainText("Touch note");
    await page.reload();
    await control(page, "Highlights and notes").tap();
    await expect(page.locator(".rail-entry")).toContainText("Touch note");
    await control(page, "Entry actions").first().tap();
    await control(page, "Edit note").tap();
    await expect(page.getByLabel("Note", { exact: true })).toContainText("A second line.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    origin.close();
    await ctx.close();
  }
});

test("article search opens the hit offline, and a reader can switch back to the original version", async ({
  page,
  context,
}) => {
  await ready(page);
  await add(page);
  await context.setOffline(true);
  await page.keyboard.press("Meta+k");
  await page.getByLabel("Search library").fill("rhythm of systems");
  await control(page, "Search in").click();
  await control(page, "Articles").click();
  await expect(page.locator(".passage mark")).toHaveText("rhythm of systems");
  await page.locator(".passages a").click();
  await expect(page.locator(".reader-find span")).toHaveText("1 / 1");
  await control(page, "Close find").click();
  await control(page, "Paper menu").click();
  await control(page, "Paper information").click();
  await page.locator('.details input[accept^=".md"]').setInputFiles({
    name: "v2.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# A second edition\n\nWith a different text."),
  });
  await expect(page.locator(".prose")).toContainText("different text");
  await page.getByLabel("Article version").selectOption("");
  await expect(page.locator(".prose")).toContainText("rhythm of systems");
  await page.reload();
  await expect(page.locator(".prose")).toContainText("rhythm of systems");
});
test("PDF and reflow follow the page being read in both directions", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  const current = page.getByLabel("Page", { exact: true });
  await current.fill("6");
  await page.keyboard.press("Enter");
  await expect(current).toHaveValue("6");
  await control(page, "Article").click();
  const part = (n: number) => page.locator(".prose section[data-page='" + n + "']");
  await expect(part(6)).toBeInViewport();
  await expect(part(1)).not.toBeInViewport();
  await part(9).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(part(9)).toBeInViewport();
  await control(page, "PDF").click();
  await expect(current).toHaveValue("9");
  await expect(page.locator(".sheet[data-page='9'] canvas:not(.pdf-detail)")).toBeVisible();
});

test("keyboard paths stay instant, keep focus and leave text editing alone", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator("#file-input").setInputFiles(markdown);
  await expect(page.locator(".paper-item")).toHaveCount(2);
  await page.keyboard.press("?");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys).toBeVisible();
  expect(await keys.evaluate((el) => el.getAnimations().length)).toBe(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+k");
  const query = page.getByRole("textbox", { name: "Search library" });
  await query.fill("Observations");
  await expect(page.locator(".paper-link")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".paper-link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  await page.keyboard.press("g");
  await expect(page.getByLabel("Page", { exact: true })).toBeFocused();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("5");
  await page.keyboard.press("n");
  await control(page, "New note").click();
  const text = page.getByLabel("Note", { exact: true });
  await text.click();
  await page.keyboard.type("n? good");
  await expect(text).toHaveText("n? good");
  await control(page, "Save note").click();
  await expect(page.locator(".rail-entry").first()).toContainText("n? good");
  await page.keyboard.press("Meta+k");
  const quick = page.getByRole("combobox", { name: "Switch to paper" });
  await expect(quick).toBeFocused();
  expect(await page.locator(".quick").evaluate((el) => el.getAnimations().length)).toBe(0);
  await quick.fill("Computing");
  await page.keyboard.press("Enter");
  await expect(page.locator(".prose .katex")).toBeVisible();
  await expect(page.locator(".article h1")).toHaveCount(1);
  await expect(page.locator(".prose h1")).toHaveText("Computing in context");
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(query).toHaveValue("Observations");
  await control(page, "Actions for Observations").click();
  await control(page, "Archive").click();
  await expect(page.locator(".paper-link")).toHaveCount(0);
  await expect(control(page, "Undo")).toBeVisible();
  await page.keyboard.press("Meta+z");
  await expect(page.locator(".paper-link")).toHaveCount(1);
});

test("a stalled read gives feedback until the bytes are ready", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      if (this.type === "application/pdf")
        await new Promise<void>((resolve) =>
          window.addEventListener("release-pdf", () => resolve(), { once: true }),
        );
      return read.call(this);
    };
  });
  await page.locator(".paper-link").click();
  await expect(page.getByText("Opening PDF…")).toBeVisible();
  await control(page, "Zoom in").click();
  await page.keyboard.press("ControlOrMeta+=");
  await expect(page.locator(".scale")).toHaveText("140%");
  await page.evaluate(() => window.dispatchEvent(new Event("release-pdf")));
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  await expect(page.locator(".sheet").first()).toHaveCSS("width", "1204px");
  await expect(page.getByText(/Opening.*…/)).toHaveCount(0);
});

test("cover presses keep a fixed target and reduced motion removes travel", async ({ page }) => {
  await ready(page);
  await add(page);
  const link = page.locator(".paper-link");
  const cover = link.locator(".cover");
  const b = (await link.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + 40);
  await page.mouse.down();
  await page.mouse.move(b.x + 48, b.y + 40);
  await expect
    .poll(() => cover.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a))
    .toBeCloseTo(0.985, 3);
  expect(await link.boundingBox()).toEqual(b);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(b.x + 40, b.y + 40);
  await page.mouse.down();
  await expect(cover).toHaveCSS("transform", "none");
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await page.setViewportSize({ width: 390, height: 844 });
  await control(page, "Show sidebar").click();
  await expect(page.locator(".sidebar")).toHaveCSS("transform", "none");
  await control(page, "Close navigation").click();
  await expect(page.locator(".sidebar")).toHaveCount(0);
});

test("saving a long note from the keyboard preserves every line and blocks empty edits", async ({
  page,
}) => {
  await ready(page);
  await add(page);
  await page.locator(".paper-link").click();
  await control(page, "Highlights and notes").click();
  await control(page, "New note").click();
  const edit = page.getByRole("textbox", { name: "Note", exact: true });
  const long = "This is a complete note.\n".repeat(620) + "Last sentence.";
  await edit.focus();
  await page.keyboard.insertText(long);
  await edit.press("Control+Enter");
  await expect(page.locator(".rail-entry")).toHaveCount(1);
  await control(page, "Entry actions").first().click();
  await control(page, "Edit note").click();
  await expect(edit).toBeVisible();
  {
    const saveCopy = page.waitForEvent("download");
    await control(page, "Editor options").click();
    await control(page, "Download Markdown").click();
    expect(
      await (await saveCopy).createReadStream().then(async (stream) => {
        let all = "";
        for await (const c of stream) all += c;
        return all;
      }),
    ).toBe(long);
  }
  await edit.focus();
  await edit.press("ControlOrMeta+a");
  await page.keyboard.insertText("  ");
  await edit.press("Control+Enter");
  await expect(control(page, "Save note")).toBeDisabled();
  await control(page, "Cancel").click();
  await control(page, "Entry actions").first().click();
  await control(page, "Edit note").click();
  await expect(edit).toBeVisible();
  {
    const saveCopy = page.waitForEvent("download");
    await control(page, "Editor options").click();
    await control(page, "Download Markdown").click();
    expect(
      await (await saveCopy).createReadStream().then(async (stream) => {
        let all = "";
        for await (const c of stream) all += c;
        return all;
      }),
    ).toBe(long);
  }
});

test("another tab importing a paper does not replace the active text or rewind it", async ({
  page,
  context,
}) => {
  await ready(page);
  await add(page, {
    ...markdown,
    buffer: Buffer.from(article + "\n\nA longer paragraph about context.".repeat(160)),
  });
  const other = await context.newPage();
  await ready(other);
  await page.locator(".paper-link").click();
  const surface = page.locator(".article-scroll");
  await expect(page.locator(".prose h1")).toBeVisible();
  const before = await surface.evaluate((el) => {
    el.querySelector("h1")!.setAttribute("data-reader-position", "here");
    el.scrollTop = el.scrollHeight * 0.61;
    return el.scrollTop;
  });
  expect(before).toBeGreaterThan(1000);
  await other.locator("#file-input").setInputFiles(pdf);
  await expect(other.locator(".paper-item")).toHaveCount(2);
  await page.keyboard.press("Meta+k");
  await expect(page.getByRole("option").filter({ hasText: "Observations" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".prose h1")).toHaveAttribute("data-reader-position", "here");
  expect(await surface.evaluate((el) => el.scrollTop)).toBe(before);
});

test("offline section jump follows the PDF destination and the article's real headings", async ({
  page,
  context,
}) => {
  await ready(page);
  const body =
    "# A long article\n\n" +
    "Introduction.\n\n".repeat(85) +
    "## Trial results\n\n" +
    "More information.\n\n".repeat(50);
  await page
    .locator("#file-input")
    .setInputFiles([pdf, { ...markdown, buffer: Buffer.from(body) }]);
  await expect(page.locator(".paper-item")).toHaveCount(2);
  await context.setOffline(true);
  await page.getByRole("link", { name: "Open Observations", exact: true }).click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  await page.keyboard.press("o");
  const picker = page.getByRole("combobox", { name: "Find a section" });
  await expect(picker).toBeFocused();
  await picker.fill("eval");
  await expect(page.getByRole("option")).toHaveText("Results and evaluation");
  await picker.press("Enter");
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("8");
  await expect(page.locator(".sheet[data-page='8'] canvas:not(.pdf-detail)")).toBeInViewport();
  await control(page, "Go to section").click();
  await picker.fill("4");
  await picker.press("Enter");
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("4");
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.getByRole("link", { name: "Open A long article", exact: true }).click();
  await expect(page.locator(".prose h2")).toHaveText("Trial results");
  await expect(page.locator(".prose h2")).not.toBeInViewport();
  await page.keyboard.press("o");
  await picker.fill("trial");
  await picker.press("Enter");
  await expect(page.locator(".prose h2")).toBeInViewport();
});

test("a PDF without bookmarks offers marked pages and only uniquely aligned article headings", async ({
  page,
  context,
}) => {
  await ready(page);
  await add(page, { ...pdf, buffer: samplePDF(12, false) });
  await page.locator(".paper-link").click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  await context.setOffline(true);
  await highlight(page);
  await control(page, "Go to section").click();
  await expect(page.getByRole("option")).toContainText("Page 1 · 1 annotation");
  await page.keyboard.press("Escape");
  await control(page, "Paper menu").click();
  await control(page, "Paper information").click();
  await page.locator('.details input[accept^=".md"]').setInputFiles({
    name: "Outline.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# Observations on Paper 7\n\n## An original selection can cross several lines.\n\n## Absent from the PDF",
    ),
  });
  await expect(page.getByLabel("Article version")).toBeVisible();
  await control(page, "Close panel").click();
  await control(page, "Article").click();
  await expect(page.locator(".prose h1")).toBeVisible();
  await control(page, "PDF").click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  await control(page, "Go to section").click();
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("option")).toHaveText("Observations on Paper 7");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("7");
});

async function studies(page: Page) {
  const files = new Map<string, Blob>();
  const data = empty();
  const ref = await stage(
    files,
    new Blob([new Uint8Array(pdf.buffer)], { type: pdf.mimeType }),
    pdf.name,
  );
  data.papers.push({ ...newRow("draft"), title: "Studies", tags: [], authors: [] });
  for (const id of ["draft", "published"]) {
    data.editions.push({
      ...newRow(id),
      paperId: "draft",
      title: id,
      pdf: ref,
      pageCount: 14,
      embeddedText: true,
    });
  }
  const backup = await pack(data, async (f) => files.get(f.id)!);
  await ready(page);
  await page.context().setOffline(true);
  await add(page, {
    name: "Studies.papers",
    mimeType: backup.type,
    buffer: Buffer.from(await backup.arrayBuffer()),
  });
}
test("attachments keep distinct article and PDF positions, including after an offline restart", async ({
  page,
}) => {
  await studies(page);
  await page.locator(".paper-link").click();
  const current = page.getByLabel("Page", { exact: true });
  const select = page.getByLabel("Attachment", { exact: true });
  await expect(current).toHaveValue("1");
  await control(page, "Article").click();
  const ninth = page.locator(".prose section[data-page='9']");
  await ninth.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(ninth).toBeInViewport();
  await control(page, "Paper menu").click();
  await control(page, "Paper information").click();
  await expect(select).toHaveValue("draft");
  await select.selectOption("published");
  await expect(current).toHaveValue("1");
  await control(page, "Article").click();
  await expect(page.locator(".prose section[data-page='1']")).toBeInViewport();
  await control(page, "PDF").click();
  await expect(current).toHaveValue("1");
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  await current.fill("4");
  await current.press("Enter");
  await expect(current).toHaveValue("4");
  await select.selectOption("draft");
  await expect(ninth).toBeInViewport();
  await control(page, "PDF").click();
  await expect(current).toHaveValue("9");
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(page.locator(".paper-link")).toBeVisible();
  await page.reload();
  await page.locator(".paper-link").click();
  await expect(current).toHaveValue("9");
  await control(page, "Paper menu").click();
  await control(page, "Paper information").click();
  await select.selectOption("published");
  await expect(current).toHaveValue("4");
});

test("one tab keeps the bookmark saved for a different attachment in another tab", async ({
  page,
  context,
}) => {
  await studies(page);
  const other = await context.newPage();
  await ready(other);
  for (const tab of [page, other]) {
    await tab.getByRole("link", { name: "Recently read" }).click();
    if (tab === page) await tab.getByRole("link", { name: "Library", exact: true }).click();
    await tab.locator(".paper-link").first().click();
    await expect(tab.locator(".sheet canvas").first()).toBeVisible();
    await control(tab, "Paper menu").click();
    await control(tab, "Paper information").click();
  }
  const save = async (tab: Page, number: string) => {
    const field = tab.getByLabel("Page", { exact: true });
    await field.fill(number);
    await field.press("Enter");
    await expect(field).toHaveValue(number);
    await tab.getByRole("link", { name: "Back to library" }).click();
    await expect(tab.locator(".paper-link").first()).toBeVisible();
  };
  await other.getByLabel("Attachment", { exact: true }).selectOption("published");
  await expect(other.locator(".sheet canvas").first()).toBeVisible();
  await save(other, "8");
  await expect(other.locator(".paper-item")).toContainText("Page 8");
  await save(page, "5");
  await expect(other.locator(".paper-item")).toContainText("Page 5");
  await page.locator(".paper-link").first().click();
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("5");
  await control(page, "Paper menu").click();
  await control(page, "Paper information").click();
  const choose = page.getByLabel("Attachment", { exact: true });
  await choose.selectOption("published");
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("8");
  await choose.selectOption("draft");
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("5");
  await choose.selectOption("published");
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("8");
  await page.getByRole("link", { name: "Back to library" }).click();
  await control(page, "Library settings").click();
  const saved = page.waitForEvent("download");
  await control(page, "Export library").click();
  expect(await (await saved).failure()).toBeNull();
});

test("the command palette jumps through folder paths and acts on the open paper offline", async ({
  page,
  context,
}) => {
  await ready(page);
  await context.setOffline(true);
  await add(page);
  const run = async (phrase: string) => {
    await page.keyboard.press("Meta+Shift+P");
    const field = page.getByRole("combobox", { name: "Find a command or folder" });
    await expect(field).toBeFocused();
    expect(await page.locator(".modal.quick").evaluate((el) => el.getAnimations().length)).toBe(0);
    await field.fill(phrase);
    await field.press("Enter");
  };
  for (const name of ["Systems", "Transactions"]) {
    await run("New folder");
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.locator("dialog").getByRole("button", { name: "Create folder" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await run(name);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await control(page, "Collapse Systems").click();
  await expect(page.locator(".tree-row.chosen")).toHaveCount(0);
  await page.keyboard.press("Meta+Shift+L");
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  await run("trans sys");
  await expect(page.locator(".tree-row.chosen")).toHaveText("Transactions");
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
  await run("Open a paper");
  await page.getByRole("combobox", { name: "Switch to paper" }).press("Enter");
  await expect(page.locator(".prose")).toContainText("rhythm of systems");
  await run("star paper");
  await expect(page.getByText("Added to Starred")).toBeVisible();
  await run("Go to Starred");
  await expect(page.locator(".paper-link")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Starred", exact: true })).toBeVisible();
  const trigger = control(page, "Sort papers");
  await trigger.focus();
  await trigger.press("Enter");
  await page.keyboard.press("ArrowUp");
  await expect(control(page, "Most annotated")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toBeFocused();
});

test("a figure stays visible offline in a paper note and a second notebook", async ({
  page,
  context,
}) => {
  const edit = page.getByRole("textbox", { name: "Note", exact: true });
  const live = page.locator(".live-block img");
  async function visibleCrop(selector: string) {
    const image = page.locator(selector).first();
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(80);
    const pixel = await image.evaluate((img: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      const c = canvas.getContext("2d")!;
      c.drawImage(img, 0, 0, 100, 100);
      return [...c.getImageData(50, 50, 1, 1).data];
    });
    expect(pixel[1]).toBeGreaterThan(pixel[0] + 65);
  }
  await ready(page);
  await add(page, pdf);
  await context.setOffline(true);
  await page.reload();
  await page.locator(".paper-link").click();
  await expect(page.locator(".textLayer span").first()).toBeVisible();
  await highlight(page);
  await control(page, "Zoom in").click();
  await control(page, "Select an area").click();
  const target = await page.locator(".area-tool").first().boundingBox();
  await page.mouse.move(target!.x + 120, target!.y + 340);
  await page.mouse.down();
  await page.mouse.move(target!.x + 360, target!.y + 430, { steps: 8 });
  await page.mouse.up();
  await control(page, "Insert area in note").click();
  await expect(edit).toBeFocused();
  await visibleCrop(".live-block img");
  await page.keyboard.insertText("The region in green.");
  await control(page, "Editor options").click();
  await control(page, "Preview note").click();
  await visibleCrop(".writing-preview img");
  await control(page, "Save note").click();
  await visibleCrop(".rail-entry .note-prose img");
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.keyboard.press("Shift+n");
  await expect(edit).toBeFocused();
  await page.keyboard.insertText("# Field notes");
  const pick = async (query: string) => {
    await control(page, "Insert block").click();
    await control(page, "From highlights…").click();
    const search = page.getByRole("combobox", { name: "Search highlights" });
    await control(page, "Areas").click();
    await expect(search).toBeFocused();
    await expect(page.getByRole("option")).toHaveCount(1);
    await visibleCrop(".quick-options img");
    await expect(page.locator(".picked-text")).toContainText("Observations");
    await search.fill(query);
    await expect(page.getByRole("option")).toHaveCount(1);
    await search.press("Enter");
    await expect(edit).toBeFocused();
  };
  await pick("Observations area");
  await expect(live).toHaveCount(1);
  await visibleCrop(".live-block img");
  await page.keyboard.type("/high");
  await page.getByRole("option", { name: /Highlights/ }).waitFor();
  await page.keyboard.press("Enter");
  const search = page.getByRole("combobox", { name: "Search highlights" });
  await expect(search).toBeFocused();
  await search.fill("an original selection");
  await expect(page.getByRole("option")).toHaveCount(1);
  await search.press("Enter");
  await expect(edit).toBeFocused();
  const download = page.waitForEvent("download");
  await control(page, "Editor options").click();
  await control(page, "Download Markdown").click();
  const source = await (await download).createReadStream();
  let md = "";
  for await (const chunk of source) md += chunk.toString();
  expect(md).toMatch(/\)\n\n> An original selection/);
  expect(md).not.toContain("/high");
  await control(page, "Save note").click();
  await expect(page.locator(".note-page")).toContainText("An original selection");
  await page.reload();
  await visibleCrop(".note-page img");
  await page.locator(".note-page img").click();
  await expect(page.getByRole("dialog", { name: "Note image" })).toBeVisible();
  await page.keyboard.press("Escape");
  const link = page.locator('.note-page a[href*="?mark="]').first();
  await expect(link).toContainText("Observations");
  await link.click();
  await expect(page.locator(".saved-ink rect").first()).toBeVisible();
  await expect(page.locator(".rail-entry.focused .area-preview-image")).toBeVisible();
});

test("zoom holds the reading point, text, ink and high resolution pixels through reversals", async ({
  page,
}) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  const scroller = page.locator(".pdf-scroll");
  await page.locator(".sheet canvas").first().waitFor();
  const pageNumber = page.getByLabel("Page", { exact: true });
  await pageNumber.fill("6");
  await pageNumber.press("Enter");
  const sheet = page.locator('.sheet[data-page="6"]');
  await sheet.locator(".textLayer span").first().waitFor();
  const run = await sheet.evaluate(async (node) => {
    const root = node.closest<HTMLElement>(".pdf-scroll")!;
    // Dispatch the first pinch before the browser delivers the pending
    // scroll. That scroll's coordinates are already in the anchor.
    root.scrollTop += 120;
    const box = root.getBoundingClientRect();
    const y = Math.round(box.top + box.height * 0.42);
    const text = node.querySelector<HTMLElement>(".textLayer")!;
    const canvas = node.querySelector("canvas")!;
    const start = node.getBoundingClientRect();
    const v = (y - start.top) / start.height;
    const errors: number[] = [];
    const sizes: number[] = [];
    let consumed = 0;
    for (const deltaY of [-8, -9, -10, 3, -12, -12, -14, -13, -15]) {
      const ev = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY,
        clientX: box.x + box.width / 2,
        clientY: y,
      });
      root.dispatchEvent(ev);
      if (ev.defaultPrevented) consumed++;
      await new Promise(requestAnimationFrame);
      const frame = node.getBoundingClientRect();
      errors.push(
        Math.abs(frame.top + frame.height * v - y),
        Math.abs(frame.width - text.getBoundingClientRect().width),
      );
      sizes.push(frame.width);
    }
    const end = performance.now() + 4200;
    while (performance.now() < end && !node.querySelector(".pdf-detail"))
      await new Promise(requestAnimationFrame);
    const final = node.getBoundingClientRect();
    return {
      drift: Math.max(...errors, Math.abs(final.top + final.height * v - y)),
      consumed,
      steps: new Set(sizes).size,
      unchanged: canvas.isConnected && text.isConnected,
      width: final.width,
      start: start.width,
    };
  });
  expect(run.consumed).toBe(9);
  expect(run.steps).toBeGreaterThan(6);
  expect(run.unchanged).toBe(true);
  expect(run.drift).toBeLessThan(1.6);
  expect(run.width).toBeGreaterThan(run.start * 2);
  const detail = sheet.locator(".pdf-detail");
  await expect(detail).toBeVisible();
  const pixels = await detail.evaluate((el: HTMLCanvasElement) => ({
    pixels: el.width * el.height,
    dpr: el.width / el.getBoundingClientRect().width,
  }));
  expect(pixels.pixels).toBeLessThan(8550000);
  expect(pixels.dpr).toBeGreaterThanOrEqual(1.24);
  await page.keyboard.press("ControlOrMeta+0");
  await expect(page.locator(".scale")).toHaveText("100%");
  await expect(detail).toHaveCount(0);
  await expect(pageNumber).toHaveValue("6");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await control(page, "Zoom in").click();
  await expect(page.locator(".scale")).toHaveText("120%");
  await expect(scroller).not.toHaveAttribute("data-zooming");
});

test("a highlight draws once, removal is immediate, and Undo restores the same anchor", async ({
  page,
}) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await page.locator(".sheet .textLayer span").first().waitFor();
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<typeof animate>) {
      const animation = animate.apply(this, args);
      if (this.parentElement?.classList.contains("pen-mark")) {
        const attr = this.parentElement.hasAttribute("data-lifting") ? "erased" : "drawn";
        const state = document.documentElement.dataset;
        state[attr] = String(Number(state[attr] ?? 0) + 1);
      }
      return animation;
    };
  });
  await highlight(page);
  const mark = page.locator(".pen-mark[data-mark]").first();
  const id = await mark.getAttribute("data-mark");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-drawn", /^[1-9]/);
  await expect
    .poll(() => mark.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  await expect(mark.locator(":scope > div > div").first()).toHaveCSS("clip-path", /^path\(/);
  const count = await root.getAttribute("data-drawn");
  await control(page, "Zoom in").click();
  await expect(page.locator(".sheet .pdf-detail").first()).toBeVisible();
  await expect(root).toHaveAttribute("data-drawn", count!);
  const text = page.locator(".textLayer span").filter({ hasText: "An original selection" }).first();
  await text.click({ position: { x: 45, y: 10 } });
  await control(page, "Remove annotation").click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(root).toHaveAttribute("data-erased", count!);
  await expect(mark).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(mark).toHaveAttribute("data-mark", id!);
  await expect
    .poll(() => mark.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  await expect(mark.locator(":scope > div > div").first()).toHaveCSS("clip-path", /^path\(/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await control(page, "Highlights and notes").click();
  await control(page, "Entry actions").first().click();
  await control(page, "Remove entry").click();
  await expect(mark).toHaveCount(0);
  await expect(root).toHaveAttribute("data-erased", count!);
  await control(page, "Undo").click();
  await expect(mark).toHaveAttribute("data-mark", id!);
  const notesSearch = page.getByRole("searchbox", { name: "Search notes" });
  await expect(notesSearch).toHaveCount(0);
  await control(page, "Note options").click();
  await control(page, "Search notes").click();
  await expect(notesSearch).toBeFocused();
  await expect(page.getByRole("searchbox", { name: "Search notes" })).toBeVisible();
});

test("undo during a multiline lift keeps every edge at its painted position", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await page.locator(".sheet .textLayer span").first().waitFor();
  await highlight(page);
  const mark = page.locator(".pen-mark").first();
  await expect
    .poll(() => mark.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<typeof animate>) {
      const animation = animate.apply(this, args);
      if (this.parentElement?.classList.contains("pen-mark")) {
        animation.pause();
        animation.currentTime = this.parentElement.hasAttribute("data-lifting") ? 35 : 0;
      }
      return animation;
    };
  });
  const text = page.locator(".textLayer span").filter({ hasText: "An original selection" }).first();
  await text.click({ position: { x: 45, y: 10 } });
  await control(page, "Remove annotation").click();
  await expect(mark).toHaveAttribute("data-lifting", "");
  const clips = () =>
    mark.evaluate((el) => [...el.children].map((line) => getComputedStyle(line).clipPath));
  const before = await clips();
  expect(before.length).toBeGreaterThan(1);
  expect(before[0]).not.toBe(before.at(-1));
  await page.keyboard.press("ControlOrMeta+z");
  await expect(mark).toBeAttached();
  await expect(mark).not.toHaveAttribute("data-lifting");
  expect(await clips()).toEqual(before);
});

test("undo on an in-flight article stroke reuses the same ink and resumes its current edge", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await ready(page);
  await add(page);
  await page.locator(".paper-link").click();
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    let added = 0;
    Element.prototype.animate = function (...args: Parameters<typeof animate>) {
      const animation = animate.apply(this, args);
      if (this.classList.contains("text-pen-stroke")) {
        animation.pause();
        animation.currentTime = added++ === 0 ? 46 : 0;
      }
      return animation;
    };
  });
  await page
    .locator(".prose p")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild!, 0);
      range.setEnd(el.firstChild!, Math.min(8, el.firstChild!.textContent!.length));
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
  await control(page, "Green highlight").click();
  const ink = page.locator(".article-ink .text-pen-stroke");
  await expect(ink).toHaveCount(1);
  const clip = () => ink.evaluate((el) => getComputedStyle(el).clipPath);
  const before = await clip();
  expect(before).toMatch(/^inset\(/);
  await page.locator(".prose mark").first().click();
  await control(page, "Remove annotation").click();
  await expect(page.locator(".prose mark")).toHaveCount(0);
  expect(await clip()).toEqual(before);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".prose mark")).toHaveCount(1);
  await expect(ink).toHaveCount(1);
  expect(await clip()).toEqual(before);
});

test("a distant article highlight stays aligned at fractional mobile widths", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await ready(page);
  await add(page, {
    ...markdown,
    buffer: Buffer.from(
      "# A long article\n\n" + "Another observation.\n\n".repeat(1250) + "The last paragraph.",
    ),
  });
  await page.locator(".paper-link").click();
  const last = page.locator(".prose p").last();
  await last.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await control(page, "Green highlight").click();
  const mark = page.locator(".prose mark");
  await expect(mark).toHaveText("The last paragraph.");
  expect(await page.locator(".article-scroll").evaluate((el) => el.scrollTop)).toBeGreaterThan(
    40000,
  );
  const drift = () =>
    mark.evaluate((el) => {
      const text = el.getBoundingClientRect();
      const stroke = document.querySelector(".article-ink .text-pen-ink")!.getBoundingClientRect();
      return Math.abs(stroke.top - text.top);
    });
  await expect.poll(drift).toBeLessThan(8);
  await control(page, "Zoom in").click();
  await mark.scrollIntoViewIfNeeded();
  await expect.poll(drift).toBeLessThan(8);
});

test("resizing with Find open preserves an unsaved comment and compact panel controls", async ({
  page,
}) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await page.locator(".sheet .textLayer span").first().waitFor();
  await highlight(page);
  await control(page, "Find in paper").click();
  await control(page, "Highlights and notes").click();
  await control(page, "Entry actions").first().click();
  await control(page, "Edit comment").click();
  const draft = page.getByRole("textbox", { name: "Comment" });
  await draft.fill("Keep this while resizing");
  await page.setViewportSize({ width: 810, height: 890 });
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("Keep this while resizing");
  await control(page, "Save comment").click();
  await expect(page.locator(".rail-entry .note-comment")).toHaveText("Keep this while resizing");
  await control(page, "Close panel").click();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.locator(".reader-find input")).toBeFocused();
  await control(page, "Highlights and notes").click();
  await expect(page.locator(".reader-find")).toHaveCount(0);
  await expect(page.locator(".rail-entry .note-comment")).toBeVisible();
});

test("navigator follows pages and find keeps its width as results change", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await page.locator(".sheet canvas").first().waitFor();
  await control(page, "Page navigator").click();
  await expect(page.locator(".thumbnail canvas").first()).toBeVisible();
  expect(await page.locator(".thumbnail canvas").count()).toBeLessThan(14);
  // The last wheel timeout must not undo a navigation made mid-pinch.
  await control(page, "Go to page 3").evaluate((button) => {
    const el = document.querySelector(".pdf-scroll")!;
    el.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: -18,
        clientX: 600,
        clientY: 240,
      }),
    );
    (button as HTMLButtonElement).click();
  });
  await expect(page.locator(".scale")).toHaveText("120%");
  await expect(page.locator(".pdf-scroll")).not.toHaveAttribute("data-zooming");
  await page.waitForTimeout(175);
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("3");
  await expect(control(page, "Go to page 3")).toHaveAttribute("aria-current", "page");
  await control(page, "Outline").click();
  await page.locator(".outline-list button").first().click();
  await expect(page.locator(".navigator")).toBeVisible();
  await control(page, "Page navigator").click();
  await page.keyboard.press("ControlOrMeta+f");
  const input = page.locator(".reader-find input");
  const bounds = await input.boundingBox();
  expect(bounds).toBeTruthy();
  let slash: number | undefined;
  for (const [needle, counter] of [
    ["reading room", "1 / 14"],
    ["not found", "0"],
    ["Paper 14", "1 / 1"],
    ["", ""],
  ]) {
    await input.fill(needle);
    await expect(page.locator(".reader-find span")).toHaveText(counter);
    expect(await input.boundingBox()).toEqual(bounds);
    await expect(page.locator(".reader-top .reader-find")).toBeVisible();
    if (counter.includes("/")) {
      const current = await page.locator(".reader-find b").first().boundingBox();
      const x = current!.x + current!.width;
      slash ??= x;
      expect(x).toEqual(slash);
    }
  }
});

test("the compact table has stable sortable headings, remembers columns and opens from the row", async ({
  page,
}) => {
  await ready(page);
  await page.locator("#file-input").setInputFiles(
    ["Second", "First", "Third"].map((name) => ({
      name: name + ".md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# " + name + "\n\nBody"),
    })),
  );
  await expect(page.locator(".paper-item")).toHaveCount(3);
  await control(page, "List view").click();
  const table = page.getByRole("table", { name: "Papers" });
  await expect(table.locator(".cover")).toHaveCount(0);
  const heading = table.locator("th.col-title");
  const bounds = await heading.boundingBox();
  const rows = table.locator("tbody tr");
  expect((await rows.first().boundingBox())!.height).toBeLessThanOrEqual(36);
  await heading.getByRole("button").click();
  await expect(heading).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toContainText("First");
  await heading.getByRole("button").click();
  await expect(heading).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toContainText("Third");
  expect(await heading.boundingBox()).toEqual(bounds);
  await control(page, "Columns").click();
  await page.getByRole("menuitemcheckbox", { name: "Opened" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Marks" }).click();
  await page.keyboard.press("Escape");
  await expect(table.locator("th.col-last")).toBeVisible();
  await expect(table.locator("th.col-marks")).toHaveCount(0);
  await page.reload();
  await expect(table.locator("th.col-last")).toBeVisible();
  await expect(heading).toHaveAttribute("aria-sort", "descending");
  await rows
    .first()
    .getByRole("button", { name: /Actions for/ })
    .click();
  await expect(control(page, "Edit details")).toBeVisible();
  await page.keyboard.press("Escape");
  const year = (await rows.first().locator(".col-year").boundingBox())!;
  await page.mouse.click(year.x + 10, year.y + 10);
  await expect(page.locator(".reading-title")).toContainText("Third");
});

test("Article keeps authored Markdown paragraphs while preserving code and inline emphasis", async ({
  page,
}) => {
  await ready(page);
  const source =
    "# Observations\n\nOne *thought*.\nAnother **paragraph** with a `link`.\na soft continuation\n\n~~~ts\none.\nTwo.\n~~~";
  await add(page, { ...markdown, buffer: Buffer.from(source) });
  await page.locator(".paper-link").click();
  const paragraphs = page.locator(".prose > p");
  await expect(paragraphs).toHaveCount(2);
  await expect(paragraphs.nth(0).locator("em")).toHaveText("thought");
  await expect(paragraphs.nth(1).locator("strong")).toHaveText("paragraph");
  await expect(paragraphs.nth(1)).toContainText("a soft continuation");
  await expect(page.locator(".prose pre")).toContainText("one.\nTwo.");
  await expect(paragraphs.first()).toHaveCSS("font-size", "16px");
  const code = paragraphs.nth(1).locator("code");
  await code.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await control(page, "Green highlight").click();
  await expect(code.locator("mark")).toHaveText("link");
  await expect(code).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.locator(".article-ink .text-pen-ink")).toBeVisible();
});

test("successive removals survive another notice and restore the original comment and anchors", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write"]);
  await ready(page);
  await add(page);
  await page.locator(".paper-link").click();
  await page.locator(".prose p").first().waitFor();
  for (const i of [0, 1]) {
    await page
      .locator(".prose p")
      .nth(i)
      .evaluate((p) => {
        const r = document.createRange();
        r.selectNodeContents(p);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(r);
      });
    await control(page, "Comment").click();
    await page.getByRole("textbox", { name: "Comment" }).fill("Original comment " + i);
    await control(page, "Save").click();
    await expect(page.locator(".prose mark").first()).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Comment" })).toHaveCount(0);
  }
  const ids = () =>
    page.locator(".prose mark").evaluateAll((els) => els.map((el) => el.dataset.mark));
  const initial = await ids();
  expect(new Set(initial).size).toBe(2);
  await control(page, "Highlights and notes").click();
  await expect(page.locator(".rail-entry")).toHaveCount(2);
  for (const remaining of [1, 0]) {
    await control(page, "Entry actions").first().click();
    await control(page, "Remove entry").first().click();
    await expect(page.locator(".rail-entry")).toHaveCount(remaining);
  }
  await expect(control(page, "Undo")).toHaveText("Undo (2)");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".rail-entry")).toHaveCount(1);
  await control(page, "Entry actions").first().click();
  await control(page, "Copy link to entry").click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  await control(page, "Undo").click();
  await expect(page.locator(".rail-entry")).toHaveCount(2);
  for (const i of [0, 1])
    await expect(
      page.locator(".note-comment").filter({ hasText: "Original comment " + i }),
    ).toHaveCount(1);
  expect(await ids()).toEqual(initial);
});

test("a clamped pinch after a high zoom pan still refreshes the visible pixels", async ({
  page,
}) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  const root = page.locator(".pdf-scroll");
  const detail = page.locator(".sheet").first().locator(".pdf-detail");
  await page.locator(".sheet canvas").first().waitFor();
  const pinch = (pan: boolean) =>
    root.evaluate((el, pan) => {
      const box = el.getBoundingClientRect();
      if (pan) el.scrollTop += 520;
      el.dispatchEvent(
        new WheelEvent("wheel", {
          cancelable: true,
          bubbles: true,
          ctrlKey: true,
          deltaY: -220,
          clientX: box.left + 250,
          clientY: box.top + 110,
        }),
      );
    }, pan);
  await pinch(false);
  await expect(page.locator(".scale")).toHaveText("500%");
  await expect(detail).toBeVisible();
  const old = await detail.evaluate((c) => c.getBoundingClientRect().top);
  await pinch(true);
  await expect(root).not.toHaveAttribute("data-zooming");
  await expect
    .poll(() => detail.evaluate((c) => c.getBoundingClientRect().top))
    .toBeGreaterThan(old - 20);
  await expect(page.locator(".scale")).toHaveText("500%");
});

test("zoom exposes no clipped page while the scroll extent catches up", async ({ page }) => {
  await ready(page);
  await add(page, { ...pdf, buffer: samplePDF(1) });
  await page.locator(".paper-link").click();
  await page.locator(".sheet canvas").first().waitFor();
  const root = page.locator(".pdf-scroll");
  const pinch = (deltaY: number) =>
    root.evaluate((el, deltaY) => {
      const rect = el.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      el.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY,
          clientX: x,
          clientY: rect.y + 10,
        }),
      );
      return (
        el.hasAttribute("data-zooming") &&
        !!document.elementFromPoint(x, rect.bottom - 20)?.closest(".sheet")
      );
    }, deltaY);
  await pinch(135);
  await expect(page.locator(".scale")).toHaveText("50%");
  expect(await pinch(-75)).toBe(true);
});

test("a phone can pinch from maximum to minimum scale without a blank strip", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await control(page, "PDF").click();
  const root = page.locator(".pdf-scroll");
  await page.locator(".sheet canvas").first().waitFor();
  const pinch = (deltaY: number) =>
    root.evaluate((el, deltaY) => {
      const rect = el.getBoundingClientRect();
      el.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY,
          clientX: rect.x + 180,
          clientY: rect.top + 4,
        }),
      );
      return (
        Math.max(
          ...Array.from(
            el.querySelectorAll(".sheet canvas"),
            (c) => c.getBoundingClientRect().bottom,
          ),
        ) - rect.bottom
      );
    }, deltaY);
  await pinch(-240);
  await expect(page.locator(".scale")).toHaveText("500%");
  await page.locator(".sheet[data-page='4'] canvas:not(.pdf-detail)").first().waitFor();
  expect(await pinch(280)).toBeGreaterThanOrEqual(-8);
  await expect(page.locator(".scale")).toHaveText("50%");
});

test("selection measures actual text at the new zoom and a reset keeps the quote", async ({
  page,
}) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await page.locator(".sheet canvas").first().waitFor();
  await control(page, "Zoom in").click();
  await expect(page.locator(".pdf-detail").first()).toBeVisible();
  await highlight(page);
  await page.keyboard.press("ControlOrMeta+0");
  await expect(page.locator(".scale")).toHaveText("100%");
  await control(page, "Highlights and notes").click();
  await expect(page.locator(".rail-entry")).toContainText(
    "An original selection can cross several lines.",
  );
  await expect(page.locator(".rail-entry")).toContainText("It should keep its position");
});

test("short final Article sections never rewind a saved PDF bookmark", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  const current = page.getByLabel("Page", { exact: true });
  await current.fill("13");
  await current.press("Enter");
  const sheet = page.locator(".sheet[data-page='13']");
  await expect(sheet).toBeInViewport();
  await page.locator(".pdf-scroll").evaluate((el) => {
    el.scrollTop += 147;
  });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const top = (await sheet.boundingBox())!.y;
  await control(page, "Article").click();
  const last = page.locator(".prose section[data-page='14']");
  await expect(last).toBeInViewport();
  await expect(page.locator(".prose section[data-page='12']")).toBeInViewport();
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.locator(".paper-link").click();
  await expect(last).toBeInViewport();
  await control(page, "PDF").click();
  await expect(sheet).toBeInViewport();
  await expect(current).toHaveValue("13");
  expect(Math.abs((await sheet.boundingBox())!.y - top)).toBeLessThan(1.5);
});

test("the offline PDF stays selectable without worker painting support", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "OffscreenCanvas");
    // A WebView without off-thread paint may also lack newer JS helpers.
    Reflect.deleteProperty(Map.prototype, "getOrInsertComputed");
    Reflect.deleteProperty(WeakMap.prototype, "getOrInsertComputed");
    Reflect.deleteProperty(Promise, "withResolvers");
  });
  await ready(page);
  await add(page, pdf);
  await context.setOffline(true);
  await page.reload();
  await page.locator(".paper-link").click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  expect(page.workers().some((worker) => worker.url().includes("pdf.renderer.min-"))).toBe(false);
  await control(page, "Zoom in").click();
  await expect(page.locator(".pdf-detail").first()).toBeVisible();
  await highlight(page);
});

test("grid actions stay above the next row and download exactly the original PDF", async ({
  page,
}) => {
  await ready(page);
  await page.locator("#file-input").setInputFiles(
    Array.from({ length: 10 }, (_, i) => ({
      ...pdf,
      name: "Trial " + i + ".pdf",
      buffer: samplePDF(i + 1),
    })),
  );
  const first = page.locator(".paper-item").first();
  await expect(page.locator(".paper-item")).toHaveCount(10);
  await first.hover();
  const name = await first.locator("a").getAttribute("title");
  const index = Number(name!.split(" ").at(-1));
  expect(Number.isInteger(index)).toBe(true);
  await first.locator("button").click();
  const file = page.waitForEvent("download");
  await control(page, "Save PDF").click();
  const { readFile } = await import("node:fs/promises");
  expect(await readFile(await (await file).path())).toEqual(samplePDF(index + 1));
});

test("activating a zoom button without pointer events keeps the controls visible", async ({
  page,
}) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  const scroller = page.locator(".pdf-scroll");
  const tools = page.getByRole("group", { name: "Reading controls" });
  await page.locator(".sheet .textLayer span").first().waitFor();
  await scroller.evaluate((root) => {
    root.scrollTop = 200;
  });
  await expect(tools).toHaveAttribute("data-rest", "");
  await control(page, "Zoom in").evaluate((button: HTMLElement) => button.click());
  await expect(page.locator(".scale")).toHaveText("120%");
  await expect(scroller).not.toHaveAttribute("data-zooming");
  await expect(tools).not.toHaveAttribute("data-rest");
  await expect(tools).toHaveCSS("opacity", "1");
  await expect(tools).toHaveAttribute("data-rest", "");
});

test("immediate keyboard reset and repeated buttons use the live pinch scale", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  const root = page.locator(".pdf-scroll");
  const sheet = page.locator(".sheet").first();
  await sheet.locator(".textLayer span").first().waitFor();
  const width = (await sheet.boundingBox())!.width;
  const pinch = (reset: boolean) =>
    root.evaluate((el, reset) => {
      const r = el.getBoundingClientRect();
      el.dispatchEvent(
        new WheelEvent("wheel", {
          ctrlKey: true,
          deltaY: -70,
          bubbles: true,
          cancelable: true,
          clientX: r.x + r.width / 2,
          clientY: r.y + r.height / 2,
        }),
      );
      if (reset) {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "0",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      } else {
        const button = document.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;
        button.click();
        button.click();
      }
    }, reset);
  await pinch(true);
  await expect(root).not.toHaveAttribute("data-zooming");
  await expect(page.locator(".scale")).toHaveText("100%");
  expect((await sheet.boundingBox())!.width).toBe(width);
  await pinch(false);
  await expect(root).not.toHaveAttribute("data-zooming");
  await expect(page.locator(".scale")).toHaveText("241%");
  expect((await sheet.boundingBox())!.width).toBeCloseTo(Math.round(width * 2.41), 0);
});

test("a sidebar jump brings a distant area into view after panning at 500%", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await page.locator(".sheet .textLayer span").first().waitFor();
  await control(page, "Highlights and notes").click();
  await control(page, "Select an area").click();
  const target = (await page.locator(".area-tool").first().boundingBox())!;
  await page.mouse.move(target.x + 125, target.y + 460);
  await page.mouse.down();
  await page.mouse.move(target.x + 215, target.y + 520, { steps: 6 });
  await page.mouse.up();
  await control(page, "Blue highlight").click();
  const area = page.locator(".saved-ink rect").first();
  await expect(area).toBeVisible();
  const root = page.locator(".pdf-scroll");
  await root.evaluate((el) => {
    const r = el.getBoundingClientRect();
    el.dispatchEvent(
      new WheelEvent("wheel", {
        ctrlKey: true,
        deltaY: -240,
        bubbles: true,
        cancelable: true,
        clientX: r.x + r.width / 2,
        clientY: r.y + r.height / 2,
      }),
    );
  });
  await expect(page.locator(".scale")).toHaveText("500%");
  await root.evaluate((el) => {
    el.scrollTo(el.scrollWidth, 0);
  });
  await expect(area).not.toBeInViewport();
  await page.locator(".rail-entry .jump").click();
  await expect(area).toBeInViewport({ ratio: 0.98 });
});

test("the sidebar cannot discard a page comment being edited", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await page.locator(".sheet .textLayer span").first().waitFor();
  await control(page, "Highlights and notes").click();
  await highlight(page);
  const text = page.locator(".textLayer span").filter({ hasText: "An original selection" }).first();
  await text.click({ position: { x: 45, y: 10 } });
  await control(page, "Comment").click();
  await page.getByRole("textbox", { name: "Comment" }).fill("I want to keep these words");
  await expect(control(page, "Remove annotation")).toBeDisabled();
  await control(page, "Entry actions").first().click();
  await expect(control(page, "Remove entry")).toBeDisabled();
  await expect(control(page, "Edit comment")).toBeDisabled();
  await control(page, "Save").click();
  await expect(page.locator(".rail-entry .note-comment")).toHaveText("I want to keep these words");
  await control(page, "Entry actions").first().click();
  await expect(control(page, "Remove entry")).toBeEnabled();
  await control(page, "Remove entry").click();
  await expect(page.locator(".rail-entry")).toHaveCount(0);
  await control(page, "Undo").click();
  await expect(page.locator(".rail-entry .note-comment")).toHaveText("I want to keep these words");
});

test("a pinch can grab another line during a button zoom without slipping", async ({ page }) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  const sheet = page.locator(".sheet").first();
  await sheet.locator(".textLayer span").first().waitFor();
  const drift = await sheet.evaluate(async (node) => {
    const root = node.closest<HTMLElement>(".pdf-scroll")!;
    const click = document.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;
    const box = root.getBoundingClientRect();
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height * 0.55);
    const frame = () => new Promise(requestAnimationFrame);
    click.click();
    click.click();
    await frame();
    await frame();
    const anchor = node.getBoundingClientRect();
    const v = (y - anchor.y) / anchor.height;
    const offsets: number[] = [];
    const sample = () => {
      const r = node.getBoundingClientRect();
      offsets.push(Math.abs(r.y + v * r.height - y));
    };
    for (let i = 0; i < 10; i++) {
      root.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          ctrlKey: true,
          cancelable: true,
          deltaY: -4,
          clientX: x,
          clientY: y,
        }),
      );
      await frame();
      sample();
    }
    const deadline = performance.now() + 4000;
    while (root.hasAttribute("data-zooming")) {
      if (performance.now() > deadline) throw Error("Zoom never settled.");
      await frame();
    }
    sample();
    return Math.max(...offsets);
  });
  expect(drift).toBeLessThan(1.6);
});

test("a press prepares the parser and a second paper gets its own document", async ({ page }) => {
  await ready(page);
  const renderers = () => page.workers().filter((w) => w.url().includes("pdf.renderer.min-"));
  const parsers = () => page.workers().filter((w) => w.url().includes("pdf.worker.min-"));
  const paints: string[] = [];
  page.on("worker", (w) => {
    if (w.url().includes("pdf.renderer.min-")) paints.push(w.url());
  });
  await page
    .locator("#file-input")
    .setInputFiles([pdf, { ...pdf, name: "Short.pdf", buffer: samplePDF(2) }]);
  await expect(page.locator(".paper-link")).toHaveCount(2);
  // Reading metadata alone doesn't require a drawing thread.
  expect(paints).toHaveLength(0);
  await page.reload();
  const link = page.getByRole("link", { name: "Open Observations", exact: true });
  await link.hover();
  expect(parsers()).toHaveLength(0);
  await page.mouse.down();
  await expect.poll(() => parsers().length).toBe(1);
  const spare = parsers()[0];
  await expect(page.locator(".lib-head")).toBeVisible();
  expect(renderers()).toHaveLength(0);
  await page.mouse.up();
  await expect(page.locator(".pages span")).toHaveText("of 14");
  await page.locator(".sheet .textLayer span").first().waitFor();
  expect(parsers()[0]).toBe(spare);
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect.poll(() => renderers().length).toBe(0);
  await page.getByRole("link", { name: "Open Short", exact: true }).click();
  await page.locator(".sheet .textLayer span").first().waitFor();
  await expect(page.locator(".pages span")).toHaveText("of 2");
  expect(parsers()).toHaveLength(1);
  expect(parsers()[0]).toBe(spare);
});

test("a jump and an offline reopen draw the requested page before the page above it", async ({
  page,
  context,
}) => {
  await ready(page);
  await add(page, pdf);
  await page.locator(".paper-link").click();
  await expect(page.locator(".sheet[data-page='1'] canvas")).toBeInViewport();
  const number = page.getByLabel("Page", { exact: true });
  const observe = () =>
    page.evaluate(() => {
      const root = document.documentElement;
      delete root.dataset.firstSheet;
      const observer = new MutationObserver((events) => {
        for (const event of events) {
          for (const node of event.addedNodes) {
            if (!(node instanceof HTMLCanvasElement)) continue;
            const sheet = node.closest<HTMLElement>(".sheet");
            if (!sheet || Number(sheet.dataset.page) < 6) continue;
            root.dataset.firstSheet = sheet.dataset.page;
            observer.disconnect();
            return;
          }
        }
      });
      observer.observe(root, { subtree: true, childList: true });
    });
  await observe();
  await number.fill("8");
  await number.press("Enter");
  const check = async () => {
    await expect(page.locator("html")).toHaveAttribute("data-first-sheet", "8");
    await expect(page.locator(".sheet[data-page='8'] canvas")).toBeInViewport();
    // Other sheets still finish, and reading order stays intact.
    await expect(page.locator(".sheet[data-page='7'] .textLayer")).toBeAttached();
    await expect(page.locator(".sheet[data-page='9'] .textLayer")).toBeAttached();
    const mounted = await page
      .locator(".sheet")
      .evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute("data-page"))));
    expect(mounted).toEqual([7, 8, 9]);
  };
  await check();
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(page.locator(".paper-link")).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".paper-link")).toBeVisible();
  await observe();
  await page.locator(".paper-link").click();
  await check();
});

test("figures wait for the PDF, release distant crops and keep an open enlargement", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  const bytes = samplePDF(12);
  const source = await stage(new Map(), new Blob([Uint8Array.from(bytes)]), pdf.name);
  const text =
    preamble({ source: source.id, pages: 12, model: "gemini-helium-low" }) +
    Array.from(
      { length: 12 },
      (_, i) =>
        "<!-- page " +
        (i + 1) +
        " -->\n\n![Figure " +
        (i + 1) +
        "](papers-figure:218,96,390,351)\n\nFigure " +
        (i + 1) +
        ". Sample rectangle.\n\n",
    ).join("");
  await page.locator("#file-input").setInputFiles([
    { ...markdown, buffer: Buffer.from(text) },
    { ...pdf, buffer: bytes },
  ]);
  await expect(page.getByText("Saved to your library", { exact: true })).toBeVisible();
  // Reproduce a fresh device where records and Markdown arrived before the
  // matching PDF. Only this test's synthetic file is missing in this context.
  await page.evaluate(
    (id) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("papers:local");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(["bytes", "available"], "readwrite");
          tx.objectStore("bytes").delete(id);
          tx.objectStore("available").delete(id);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
    source.id,
  );
  await page.reload();
  await page.locator(".paper-link").click();
  await control(page, "Article").click();
  const figures = page.locator(".paper-figure img");
  const first = figures.first();
  const last = figures.last();
  const waiting = control(page, "Figure 1 · Waiting for PDF download");
  await expect(waiting).toBeDisabled();
  await waiting.evaluate((el) => (el as HTMLButtonElement).click());
  await expect(page.locator(".article-scroll")).toBeVisible();
  const second = await context.newPage();
  await ready(second);
  await second.locator("#file-input").setInputFiles({ ...pdf, buffer: bytes });
  await expect(first).toBeVisible();
  await second.close();
  const old = await first.getAttribute("src");
  await first.click();
  const modal = page.getByRole("dialog", { name: "Figure 1", exact: true });
  await expect(modal.locator("img")).toBeVisible();
  await last.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(last).toBeVisible();
  await expect(first).not.toHaveAttribute("src");
  expect(
    await page.evaluate(
      async (url) =>
        fetch(url!).then(
          () => true,
          () => false,
        ),
      old,
    ),
  ).toBe(false);
  await control(page, "Actual size").click();
  expect(
    await modal.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(0);
  await modal.getByRole("button", { name: "Close" }).click();
  await first.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(first).toBeVisible();
  await expect(last).not.toHaveAttribute("src");
  expect(await first.getAttribute("src")).not.toBe(old);
});

test("a source-bound article reopens with real offline figures and jumps to the pictured page", async ({
  page,
  context,
}) => {
  await ready(page);
  const bytes = samplePDF(2);
  const files = new Map();
  const source = await stage(
    files,
    new Blob([Uint8Array.from(bytes)], { type: "application/pdf" }),
    "Diagrams.pdf",
  );
  const meta = preamble({
    source: source.id,
    pages: 2,
    pageAspect: [612 / 792, 612 / 792],
    model: "gemini-helium-low",
  });
  const raw =
    meta +
    "\n<!-- page 1 -->\n\n## A first section\n\nText in the first part.\n\n<!-- page 2 -->\n\n### A diagram\n\n![Figure 1](papers-figure:218,96,390,351)  \nFigure 1. The original green rectangle.\n\n![Unknown](https://example.invalid/never.png)\n";
  const remote: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("example.invalid")) remote.push(r.url());
  });
  await add(page, { ...pdf, buffer: bytes });
  await page
    .locator("#file-input")
    .setInputFiles({ ...markdown, name: "Diagrams.md", buffer: Buffer.from(raw) });
  await expect(page.getByText("Article attached", { exact: true })).toBeVisible();
  await expect(page.locator(".paper-item")).toHaveCount(1);
  await page.locator(".paper-link").click();
  await control(page, "Article").click();
  const figure = page.locator(".paper-figure img");
  await expect(figure).toBeVisible();
  await expect(page.locator(".paper-figure figcaption")).toHaveText(
    "Figure 1. The original green rectangle.",
  );
  const paint = () =>
    figure.evaluate((el: HTMLImageElement) => {
      if (!el.naturalWidth) return "";
      const c = document.createElement("canvas");
      c.width = c.height = 8;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(el, 0, 0, 8, 8);
      const [r, g, b] = ctx.getImageData(4, 4, 1, 1).data;
      return g > r * 2 && g > b * 1.5 ? "green" : "other";
    });
  await expect.poll(paint).toBe("green");
  await context.setOffline(true);
  await page.reload();
  await expect.poll(paint).toBe("green");
  await figure.click();
  await expect(page.getByRole("dialog", { name: "Figure 1" })).toBeVisible();
  await control(page, "Actual size").click();
  await control(page, "Fit figure").click();
  await control(page, "View page 2 in PDF").click();
  await expect(page.getByLabel("Page", { exact: true })).toHaveValue("2");
  expect(remote).toEqual([]);
});
