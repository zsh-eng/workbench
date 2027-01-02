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
    await page.goto(service.url);
    const input = page.locator(".cm-content").first();
    await expect(input).toContainText("three");
    const opened = performance.now() - start;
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
    assert(
      !requests.some((url) => /loro.*wasm|\/api\/changes|write\.worker/.test(url)),
      requests.join(","),
    );
    assert.deepEqual(errors, []);
    console.log({
      browser: engine.name(),
      openedMs: Math.round(opened),
      merge: true,
      compare: true,
      watch: true,
      search: true,
    });
  } finally {
    await browser.close();
    await service.stop();
    rmSync(root, { recursive: true, force: true });
  }
}
