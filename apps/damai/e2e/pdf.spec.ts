import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { button, editor, focus, key, panes, test } from "./steps";

// Alternating page geometry, headings and colors let us check the actual
// pixels without fixture files or another PDF library.
function sample(pages: number) {
  const refs = Array.from({ length: pages }, (_, i) => 4 + i * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${refs.map((n) => n + " 0 R").join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [index, object] of refs.entries()) {
    const [w, h] = index % 2 ? [792, 612] : [612, 792];
    const color = index % 2 ? "0.9 0.3 0.1" : "0.1 0.4 0.5";
    const stream = `${color} rg 36 ${h - 120} ${w - 72} 84 re f\n1 g BT /F1 26 Tf 60 ${h - 86} Td (Sheet ${index + 1}) Tj ET\n`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${object + 1} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    );
  }
  let data = "%PDF-1.4\n",
    xref = "0000000000 65535 f \n";
  for (const [index, obj] of objects.entries()) {
    xref += String(data.length).padStart(10, "0") + " 00000 n \n";
    data += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const count = objects.length + 1;
  data += `xref\n0 ${count}\n${xref}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF\n`;
  return Buffer.from(data);
}

async function attach(page: Page, buffer: Buffer) {
  await page
    .locator("#pick-files")
    .setInputFiles({ name: "Sheets.pdf", mimeType: "application/pdf", buffer });
  await expect(focus(page)).toHaveAttribute("aria-label", "Sheets.pdf");
}

const pdf = (page: Page) => focus(page).getByRole("region", { name: /PDF page/ });
async function checkPage(page: Page, number: number) {
  await expect(pdf(page)).toHaveAccessibleName(new RegExp("^PDF page " + number + " of "));
  await expect(pdf(page)).toHaveText("Sheet " + number);
  const canvas = pdf(page).locator("canvas");
  await expect(canvas).toBeVisible();
  const [red, blue] = await canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(el, 0, 0, 100, 100);
    const data = ctx.getImageData(50, 10, 1, 1).data;
    return [data[0], data[2]];
  });
  expect(red > blue).toBe(number % 2 === 0);
}

test("offline PDF jumps, keyboard navigation, zoom and independent split panes", async ({
  app,
  browserName,
}) => {
  expect(app.workers().some((w) => w.url().includes("pdf.worker"))).toBe(false);
  await app.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await app.reload();
  await expect(editor(app)).toBeVisible();
  expect(await app.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  // Playwright's WebKit offline switch also rejects local blob: reads.
  // Block HTTP requests that escaped the worker instead.
  if (browserName === "webkit")
    await app.route(/^https?:/, (route) => route.abort("internetdisconnected"));
  else await app.context().setOffline(true);
  await attach(app, sample(501));
  await checkPage(app, 1);
  await expect(app.locator("iframe")).toHaveCount(0);
  await expect(button(app, "Previous page")).toBeDisabled();
  const input = app.getByLabel("Page number");
  await input.fill("500");
  await input.press("Enter");
  await checkPage(app, 500);
  await pdf(app).focus();
  await key(app, "End");
  await checkPage(app, 501);
  await expect(button(app, "Next page")).toBeDisabled();
  await key(app, "Home");
  await key(app, "PageDown");
  await checkPage(app, 2);
  await button(app, "Zoom in").click();
  const zoom = app.getByLabel("PDF zoom");
  await expect(zoom).toHaveValue("125");
  await zoom.selectOption("width");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await checkPage(app, 2);
  await expect(focus(app).getByLabel("PDF zoom")).toHaveValue("width");
  await focus(app).getByRole("button", { name: "Previous page" }).click();
  await checkPage(app, 1);
  await expect(panes(app).first().getByLabel("Page number")).toHaveValue("2");
  const canvas = pdf(app).locator("canvas");
  const initial = await canvas.evaluate((el: HTMLCanvasElement) => {
    const sheet = el.parentElement!;
    // The old canvas must remain until its replacement is ready. The
    // observer records any frame in which the page disappears.
    const observer = new MutationObserver(() => {
      if (!sheet.querySelector("canvas")) sheet.dataset.blank = "true";
    });
    observer.observe(sheet, { childList: true });
    return el.width;
  });
  const seam = app.getByRole("separator", { name: "Resize columns" });
  await seam.press("ArrowRight");
  await expect
    .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width))
    .toBeLessThan(initial);
  await expect(app.locator("canvas")).toHaveCount(2);
  await expect(pdf(app).locator("[data-blank]")).toHaveCount(0);
});

test("PDF copies inherit a reading position, then remember independent pages, zoom and pan", async ({
  app,
}) => {
  await attach(app, sample(8));
  await checkPage(app, 1);
  // The PDF zoom select is also a combobox.
  const command = async (name: string) => {
    await key(app, "Mod+k");
    const field = app.getByRole("combobox", { name: "Commands" });
    await field.fill(name);
    await app.getByRole("option").filter({ hasText: name }).first().click();
  };
  await command("Show tab bar");
  const tab = (n: number) =>
    focus(app).getByRole("tab", { name: "Sheets.pdf · " + n, exact: true });
  const zoom = focus(app).getByLabel("PDF zoom");
  const page = focus(app).getByLabel("Page number");
  const goto = async (number: number) => {
    await page.fill(String(number));
    await page.press("Enter");
    await checkPage(app, number);
  };
  const checkPlace = async (x = 1 / 3, y = 2 / 3) => {
    await checkPage(app, 4);
    await expect(zoom).toHaveValue("300");
    await expect
      .poll(() =>
        pdf(app).evaluate(
          (el, target) =>
            Math.max(
              Math.abs(el.scrollLeft / (el.scrollWidth - el.clientWidth) - target.x),
              Math.abs(el.scrollTop / (el.scrollHeight - el.clientHeight) - target.y),
            ),
          { x, y },
        ),
      )
      .toBeLessThan(0.01);
  };
  await goto(4);
  // Pan as soon as the zoomed sheet has geometry, before the first
  // ResizeObserver callback. That callback must not undo the user's pan.
  await pdf(app).evaluate((el) => {
    const changed = new MutationObserver(() => {
      const w = el.scrollWidth - el.clientWidth,
        h = el.scrollHeight - el.clientHeight;
      if (w <= 0 || h <= 0) return;
      changed.disconnect();
      el.scrollTo(w / 3, (2 * h) / 3);
    });
    changed.observe(el, { attributes: true, attributeFilter: ["style"], subtree: true });
  });
  await zoom.selectOption("300");
  await checkPlace();
  await command("Duplicate tab");
  await expect(tab(2)).toHaveAttribute("aria-selected", "true");
  await checkPlace();
  await goto(7);
  await expect.poll(() => pdf(app).evaluate((el) => el.scrollTop + el.scrollLeft)).toBe(0);
  await zoom.selectOption("width");
  await tab(1).click();
  await checkPlace();
  await tab(2).click();
  await checkPage(app, 7);
  await expect(zoom).toHaveValue("width");
  await command("Close tab");
  await checkPlace();
  await command("Reopen closed tab");
  await checkPage(app, 7);
  await expect(zoom).toHaveValue("width");
  // A backgrounded mobile process can disappear without a pagehide.
  const saved = await app.evaluate(() => {
    const key = "damai.pdf." + localStorage.getItem("damai.v1.current");
    localStorage.removeItem(key);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    return (
      JSON.parse(localStorage.getItem(key) ?? "[]") as [string, { page: number; zoom: unknown }][]
    ).map(([, pos]) => [pos.page, pos.zoom]);
  });
  expect(saved).toEqual(
    expect.arrayContaining([
      [4, 300],
      [7, "width"],
    ]),
  );
  await app.reload();
  await checkPage(app, 7);
  await expect(zoom).toHaveValue("width");
  await tab(1).click();
  await checkPlace();

  // Closing the last tab removes its pane. Reopening transfers the place
  // to a fresh tab in the original pane, which already has this PDF twice.
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await checkPlace();
  await goto(8);
  await zoom.selectOption("150");
  await command("Close tab");
  await expect(panes(app)).toHaveCount(1);
  await checkPlace();
  await command("Reopen closed tab");
  await expect(tab(3)).toHaveAttribute("aria-selected", "true");
  await checkPage(app, 8);
  await expect(zoom).toHaveValue("150");

  // A native command can arrive while the scroll event is still queued.
  await tab(1).click();
  await checkPlace();
  await pdf(app).evaluate((el) => {
    el.scrollTo(
      (2 * (el.scrollWidth - el.clientWidth)) / 3,
      (el.scrollHeight - el.clientHeight) / 3,
    );
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id: "tab.duplicate" } }));
  });
  await expect(tab(2)).toHaveAttribute("aria-selected", "true");
  await checkPlace(2 / 3, 1 / 3);
});

test("the PDF parser can fall back to the main thread", async ({ app }) => {
  await app.evaluate(() => Reflect.deleteProperty(window, "Worker"));
  await attach(app, sample(1));
  await checkPage(app, 1);
  expect(app.workers().some((worker) => worker.url().includes("pdf.worker."))).toBe(false);
});

test("unreadable PDFs retain a byte-exact download", async ({ app }) => {
  const bytes = Buffer.from("%PDF-1.4\ninvalid");
  await attach(app, bytes);
  await expect(app.getByText("Couldn’t preview this PDF.")).toBeVisible();
  await expect
    .poll(
      () => app.workers().filter((worker) => /pdf\.(worker|renderer)/.test(worker.url())).length,
    )
    .toBe(0);
  const pending = app.waitForEvent("download");
  await button(app, "Download file").click();
  const download = await pending;
  expect(await readFile(await download.path())).toEqual(bytes);
  await download.delete();
});

test.describe("native PDF assets", () => {
  test.use({
    hasTouch: true,
    deviceScaleFactor: 3,
    viewport: { width: 320, height: 760 },
    serviceWorkers: "block",
  });
  test("renders in older phone engines with frames blocked", async ({
    page,
    baseURL,
    browserName,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(
      (platform) => Object.assign(window, { damaiNative: { platform } }),
      browserName === "webkit" ? "ios" : "android",
    );
    // A module worker has a separate set of built-ins from its page.
    function olderRuntime() {
      for (const target of [Map.prototype, WeakMap.prototype]) {
        Reflect.deleteProperty(target, "getOrInsert");
        Reflect.deleteProperty(target, "getOrInsertComputed");
      }
      Reflect.deleteProperty(Promise, "withResolvers");
      Reflect.deleteProperty(Promise, "try");
      Reflect.deleteProperty(Uint8Array, "fromBase64");
      Reflect.deleteProperty(Uint8Array.prototype, "toBase64");
    }
    await page.addInitScript(olderRuntime);
    const altered = new Set<string>();
    const policy =
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; manifest-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "blob:") return route.continue();
      if (url.origin !== baseURL) {
        errors.push("Non-local request");
        return route.abort();
      }
      const response = await route.fetch();
      const worker = url.pathname.match(/\/pdf\.(worker|renderer)\.min-.*\.m?js$/);
      if (worker) altered.add(worker[1]);
      const headers = response.headers();
      if (worker) {
        delete headers["content-length"];
        delete headers["content-encoding"];
      }
      return route.fulfill({
        response,
        ...(worker
          ? { body: "(" + olderRuntime.toString() + ")();\n" + (await response.text()) }
          : {}),
        headers: {
          ...headers,
          "content-security-policy": policy,
          "x-content-type-options": "nosniff",
        },
      });
    });
    await page.goto("/");
    await expect(editor(page)).toBeVisible();
    expect(await page.evaluate(() => "withResolvers" in Promise)).toBe(false);
    await attach(page, sample(2));
    await checkPage(page, 1);
    const canvas = pdf(page).locator("canvas");
    expect(
      await canvas.evaluate((el: HTMLCanvasElement) => el.width / el.getBoundingClientRect().width),
    ).toBeCloseTo(3, 1);
    await button(page, "Next page").tap();
    await checkPage(page, 2);
    await page.getByLabel("PDF zoom").selectOption("200");
    await expect.poll(() => pdf(page).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await expect(button(page, "Download file")).toBeInViewport({ ratio: 1 });
    await expect(button(page, "Previous page")).toBeInViewport({ ratio: 1 });
    expect(errors).toEqual([]);
    expect(altered).toEqual(new Set(["worker", "renderer"]));
    for (const name of altered) {
      expect(page.workers().some((w) => w.url().includes("pdf." + name + ".min-"))).toBe(true);
    }
  });
});
