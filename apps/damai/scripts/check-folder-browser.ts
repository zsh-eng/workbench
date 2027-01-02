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
import { button, editor, key, run } from "../e2e/steps";
import { browse, create, destination, journal } from "../e2e/journal-steps";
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
    // The body can now arrive before a title. Provisional tabs must not
    // create a blank file or divert the first checkpoint to Recovered/.
    await key(page, "Mod+n");
    await expect(editor(page)).toBeFocused();
    const untitled = join(root, "Untitled.md");
    assert.equal(existsSync(untitled), false);
    await page.keyboard.insertText("First line");
    await key(page, "Mod+s");
    await expect
      .poll(() => existsSync(untitled) && readFileSync(untitled, "utf8"))
      .toBe("First line");
    await key(page, "F2");
    const name = page.getByRole("textbox", { name: "Filename" });
    await expect(name).toHaveValue("Untitled");
    await name.fill("Observations");
    await expect(page.getByRole("checkbox", { name: "Update links to this file" })).toHaveCount(0);
    await name.press("Enter");
    const renamed = join(root, "Observations.md");
    await expect
      .poll(() => existsSync(renamed) && readFileSync(renamed, "utf8"))
      .toBe("First line");
    assert.equal(existsSync(untitled), false);
    assert.equal(readdirSync(recovered).length, 1);

    await run(page, "Move to folder");
    await page.getByRole("combobox", { name: "Search folders" }).fill("Empty");
    await expect(page.getByRole("checkbox", { name: "Update links to this file" })).toHaveCount(0);
    await page.getByRole("option", { name: "Empty", exact: true }).click();
    const moved = join(root, "Empty", "Observations.md");
    await expect.poll(() => existsSync(moved) && readFileSync(moved, "utf8")).toBe("First line");
    assert.equal(existsSync(renamed), false);

    // The Journal file browser is a separate mount, even over loopback.
    const before = new Set(readdirSync(root, { recursive: true, encoding: "utf8" }));
    await journal(page);
    await create(page, "Private entry", "Journal only");
    await browse(page, "Files");
    await expect(button(page, "Open Private entry")).toBeVisible();
    await destination(page, "Notes").click();
    await expect(editor(page)).toHaveText("First line");
    assert.deepEqual(new Set(readdirSync(root, { recursive: true, encoding: "utf8" })), before);
    assert.equal(readFileSync(moved, "utf8"), "First line");
    assert.deepEqual(await activated(), [
      "damai.plugin.folder",
      "damai.plugin.properties",
      "damai.plugin.journal",
    ]);
    // Exercise actual folder watches, including asset-only edits and a page
    // whose restored position is unreachable until its image is decoded.
    const book = join(root, "Guide");
    mkdirSync(book);
    const art = join(book, "tall.svg");
    const picture = (height: number) =>
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="' +
      height +
      '"><rect width="120" height="120"/></svg>';
    writeFileSync(art, picture(2400));
    const index = join(book, "index.md");
    writeFileSync(index, "# Heights\n\n![Scale](tall.svg)\n\n## Bottom\n\nNotes.");
    await page.getByRole("treeitem", { name: "Guide", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin as guide" }).click();
    const image = page.locator(".guide img");
    // WebKit reports resolved SVG dimensions, Chromium intrinsic ones.
    const ratio = () => image.evaluate((el) => el.clientHeight / el.clientWidth);
    await expect.poll(ratio).toBeCloseTo(4, 2);
    const scroll = page.locator(".guide-scroll");
    await scroll.evaluate((el) => (el.scrollTop = 1100));
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(1100);
    await button(page, "Back to notes").click();
    await button(page, "Guide").click();
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(1100);
    writeFileSync(art, picture(1800));
    await expect.poll(ratio).toBeCloseTo(3, 2);
    await button(page, "Article").click();
    writeFileSync(index, "# Changed\n\n## New heading");
    await expect(button(page, "New heading")).toBeVisible();
    unlinkSync(index);
    await expect(page.locator(".guide-empty")).toBeVisible();
    await expect(button(page, "New heading")).toHaveCount(0);
    assert((await activated()).includes("damai.plugin.guides"));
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
      inlineNaming: true,
      journalIsolation: true,
      guides: true,
    });
  } finally {
    await browser.close();
    await service.stop();
    rmSync(root, { recursive: true, force: true });
  }
}
