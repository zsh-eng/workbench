// Real editor and loopback server, disposable files only. Build Damai first.
import { strict as assert } from "node:assert";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, expect } from "@playwright/test";
import { serveFolder } from "./folder";

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  const root = mkdtempSync(join(tmpdir(), "damai-directory-"));
  const file = join(root, "Alpha.md");
  writeFileSync(file, "one\ntwo\nthree");
  const service = serveFolder({ root, port: 0, staticRoot: process.env.DAMAI_FOLDER_DIST });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    const start = performance.now();
    await page.goto(service.launchURL);
    const input = page.locator(".cm-content").first();
    await expect(input).toContainText("three");
    const opened = performance.now() - start;
    assert.equal(page.url(), service.url + "/?folder=1");
    await page.reload();
    await expect(input).toContainText("three");
    mkdirSync(join(root, "Empty"));
    await expect(page.locator("[data-path=Empty]")).toHaveCount(1);
    const disk = () => readFileSync(file, "utf8");
    // A different writer wins the race between keystrokes and flush.
    await input.focus();
    await page.keyboard.press("Meta+ArrowUp");
    await page.keyboard.insertText("Mac ");
    writeFileSync(file, "one\ntwo\nserver");
    await expect.poll(disk).toBe("Mac one\ntwo\nserver");
    await expect(input).toContainText("server");
    await page.keyboard.press("Meta+ArrowUp");
    await page.keyboard.insertText("Left ");
    writeFileSync(file, "Right one\ntwo\nserver");
    const recovered = join(root, "Recovered");
    await expect.poll(() => existsSync(recovered) && readdirSync(recovered).length).toBe(1);
    assert.equal(
      readFileSync(join(recovered, readdirSync(recovered)[0]), "utf8"),
      "Left Mac one\ntwo\nserver",
    );
    assert.equal(disk(), "Right one\ntwo\nserver");
    await page.getByRole("button", { name: "Compare" }).click();
    await expect(page.locator(".cm-content")).toHaveCount(2);
    await expect(page.locator(".cm-content").last()).toContainText("Left Mac one");
    writeFileSync(file, "updated by agent");
    await expect(input).toContainText("updated by agent");
    renameSync(file, join(root, "Beta.md"));
    await expect(page.locator('[data-path="Beta.md"]')).toHaveCount(1);
    await expect(input).toContainText("updated by agent");
    await page.keyboard.press("Meta+Shift+f");
    const search = page.getByRole("combobox", { name: "Search vault" });
    await search.fill("body:updated");
    await expect(page.getByRole("option", { selected: true })).toContainText("updated");
    unlinkSync(join(root, "Beta.md"));
    await expect(page.locator(".cm-content")).toHaveCount(1);
    await page.keyboard.press("Escape");
    const activated = () =>
      page.evaluate(() =>
        performance
          .getEntriesByType("measure")
          .map((e) => e.name)
          .filter((name) => name.startsWith("damai.plugin.")),
      );
    assert.deepEqual(await activated(), ["damai.plugin.folder"]);
    assert.equal(await page.evaluate(() => navigator.serviceWorker.controller), null);
    // Exercise the merged properties editor against real files, including
    // a comment and a passive remote image which must not make a request.
    const yaml = join(root, "Book.md");
    const body =
      "---\nkindle-sync:\n  author: Earlier # keep\n  highlightsCount: 42\n---\nBook\n\n![image](https://outbound.invalid/test.png)";
    writeFileSync(yaml, body);
    await page.locator('[data-path="Book.md"]').click();
    const inline = page.locator('[data-properties="inline"]');
    await inline.getByRole("button", { name: "Edit Author" }).click();
    const author = inline.getByRole("textbox", { name: "Author" });
    await author.fill("Later");
    await author.press("Enter");
    await expect.poll(() => readFileSync(yaml, "utf8")).toBe(body.replace("Earlier", "Later"));
    await page.keyboard.press("Meta+Shift+b");
    await page
      .getByRole("complementary", { name: "Note details" })
      .getByRole("button", { name: "Properties", exact: true })
      .click();
    await expect(page.locator('[data-properties="inspector"]')).toContainText("Later");
    await expect(page.getByRole("button", { name: "Version history" })).toHaveCount(0);
    assert.deepEqual(await activated(), ["damai.plugin.folder", "damai.plugin.properties"]);
    assert(
      !requests.some((url) =>
        /\.wasm|\/api\/changes|(?:write|format|pdf)\.worker|\/katex-|\/Journal-|\/Pdf-/.test(url),
      ),
      requests.join(","),
    );
    assert(!requests.some((r) => r.includes(service.access)));
    assert.deepEqual(
      requests.filter((r) => /^https?:/.test(r) && new URL(r).origin !== service.url),
      [],
    );
    assert.deepEqual(errors, []);
    console.log({
      browser: engine.name(),
      openedMs: Math.round(opened),
      merge: true,
      compare: true,
      watch: true,
      search: true,
      properties: true,
    });
  } finally {
    await browser.close();
    await service.stop();
    rmSync(root, { recursive: true, force: true });
  }
}
