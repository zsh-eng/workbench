// Exercise the app and bridge as packaged, with a synthetic Android document
// provider. Every request is served directly from the signed APK or rejected.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

const origin = "https://appassets.androidplatform.net";
const types = {
  html: "text/html",
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
  woff2: "font/woff2",
  woff: "font/woff",
  svg: "image/svg+xml",
  json: "application/json",
  webmanifest: "application/manifest+json",
  png: "image/png",
};

// Android delivers its MessagePort after page load. No selection is made
// until a user command requests the system document or folder picker.
function connect({ folder, single }) {
  const { port1, port2 } = new MessageChannel();
  const host = (window.provider = { calls: [], status: "", saved: [], complete: false });
  let pending = [];
  port1.onmessage = ({ data }) => {
    const request = JSON.parse(data);
    if (request.op === "appearance") {
      host.status = request.theme;
      return;
    }
    if (request.op === "bindings") {
      host.keys = Object.fromEntries(request.bindings.map(({ id, chord }) => [id, chord]));
      return;
    }
    host.calls.push(request.op);
    let result = true;
    switch (request.op) {
      case "pick":
        pending = [...(request.folder ? folder : single)];
        break;
      case "read": {
        const parts = pending.splice(0, 32);
        result = { parts, done: !pending.length };
        break;
      }
      case "begin":
        host.filename = request.filename;
        break;
      case "write":
        host.saved.push(request.data);
        break;
      case "save":
        host.complete = true;
        break;
      case "reset":
        pending = [];
        break;
      default:
        throw Error("Unexpected operation " + request.op);
    }
    port1.postMessage(JSON.stringify({ result }));
  };
  window.postMessage("damai.connect", location.origin, [port2]);
}

function file(path, text) {
  return {
    path,
    type: "text/markdown",
    modified: 1,
    more: false,
    data: Buffer.from(text).toString("base64"),
  };
}

await test("packaged workspace imports across native batches and exports the same bytes after reload", async () => {
  const path = process.argv[2];
  assert(path, "Provide a Damai debug APK path");
  const apk = unzipSync(readFileSync(path));
  assert(apk["classes.dex"] && apk["assets/web/damai-native.js"]);
  assert(!apk["assets/web/sw.js"]);
  const hub = strFromU8(apk["assets/web/damai-hub.txt"]);
  const journal = strFromU8(apk["assets/web/damai-connect.txt"])
    .split("\n")
    .find((url) => url.endsWith("/api/journal"));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 393, height: 850 },
    });
    // Desktop Chromium on Mac otherwise tests the Command-key path.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { value: "Linux armv8l" });
    });
    const failures = [];
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "blob:") return route.continue();
      const path = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
      const bytes = apk["assets/web" + path];
      if (url.origin !== origin || !bytes) {
        failures.push(url.href);
        return route.abort();
      }
      return route.fulfill({
        body: Buffer.from(bytes),
        contentType: types[path.split(".").pop()] ?? "application/octet-stream",
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => failures.push(error.message));
    const invoke = (id) =>
      page.evaluate(
        (id) => window.dispatchEvent(new CustomEvent("damai:command", { detail: { id } })),
        id,
      );
    const shortcut = (chord) =>
      page.evaluate(
        (detail) => window.dispatchEvent(new CustomEvent("damai:shortcut", { detail })),
        chord,
      );
    const folder = Array.from({ length: 130 }, (_, i) =>
      file("Fixture/Logs/Trail " + i + ".md", "# Trail " + i + "\n\nRain 雨\n"),
    );
    for (const name of ["build", "dist", "target", "vendor"]) {
      folder.push(file(`Fixture/${name}/Ideas.md`, `# Ideas for ${name}\n`));
    }
    const single = [file("Single.md", "# Selected test file\n\nA stand-alone note.")];

    for (const first of [true, false]) {
      if (first) await page.goto(origin + "/");
      else await page.reload();
      await page.locator(".cm-content").first().waitFor();
      assert.deepEqual(
        await page.evaluate(() => [
          window.damaiNative.platform,
          window.damaiNative.hubOrigin ?? "",
          window.damaiNative.journalOrigin ?? "",
        ]),
        ["android", hub, journal ? new URL(journal).origin : ""],
      );
      await page.evaluate(connect, { folder, single });
      await page.waitForFunction(() => window.provider.status && window.provider.keys);
      assert.deepEqual(await page.evaluate(() => window.provider.calls), []);
      assert.equal(
        await page.evaluate(() => window.provider.keys["view.commands"]),
        first ? "Mod+p" : "Mod+o",
      );
      await invoke("view.shortcuts");
      const filter = page.getByLabel("Filter shortcuts");
      await filter.pressSequentially("Commands");
      assert.equal(await filter.inputValue(), "Commands");
      await page.getByRole("button", { name: "Shortcut for Commands", exact: true }).click();
      if (first) {
        // The recorder must get the chord before Quick open can handle it.
        // The updated chord must also survive a reload.
        await shortcut("Mod+o");
        await page.getByRole("button", { name: "Reassign" }).click();
        await page.waitForFunction(() => window.provider.keys["view.commands"] === "Mod+o");
      } else {
        await page.keyboard.press("Backspace");
        await page.waitForFunction(() => !window.provider.keys["view.commands"]);
      }
      assert.equal(await page.evaluate(() => "view.quickOpen" in window.provider.keys), false);
      await page.getByRole("button", { name: "Close settings" }).click();
      await shortcut("Mod+p");
      assert.equal(await page.getByRole("dialog").count(), 0);
      await shortcut("Mod+o");
      if (!first) {
        assert.equal(await page.getByRole("dialog").count(), 0);
        await invoke("view.commands");
      }
      await page.getByPlaceholder("Type a command…").waitFor();
      await page.keyboard.press("Escape");
      if (first) {
        await invoke("vault.import");
        await page.getByText(`${folder.length} files imported`).waitFor();
        await invoke("file.open");
        await page
          .locator(".cm-content")
          .filter({ hasText: "Selected test file" })
          .first()
          .waitFor();
        await invoke("view.commands");
        await page.locator("input:not([type=file]):not([type=checkbox])").first().waitFor();
        const back = await page.evaluate(() =>
          window.dispatchEvent(new CustomEvent("damai:back", { cancelable: true })),
        );
        assert.equal(back, false);
      } else {
        await invoke("vault.switch");
        await page.getByRole("button", { name: "Rename", exact: true }).click();
        const label = page.getByRole("textbox", { name: "Rename vault" });
        await label.fill("...Fieldwork: 2026");
        await label.press("Enter");
        await label.waitFor({ state: "hidden" });
      }
      await invoke("vault.export");
      await page.waitForFunction(() => window.provider.complete);
      const { filename, saved } = await page.evaluate(() => window.provider);
      assert.equal(filename, first ? "Fieldwork.zip" : "Fieldwork- 2026.zip");
      const zip = unzipSync(Buffer.concat(saved.map((chunk) => Buffer.from(chunk, "base64"))));
      for (const record of [...folder, ...single]) {
        const key = record.path.replace(/^Fixture\//, "");
        assert.equal(Buffer.from(zip[key]).toString("base64"), record.data, key);
      }
      assert.deepEqual(failures, []);
    }
  } finally {
    await browser.close();
  }
});
