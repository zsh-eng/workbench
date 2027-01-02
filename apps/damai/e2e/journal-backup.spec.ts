import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { button, editor, key, test } from "./steps";
import {
  journal,
  send,
  rows,
  create,
  track,
  editing,
  input,
  stageJetty,
  doc,
  browse,
} from "./journal-steps";

const sync = (page: Page) => page.getByRole("region", { name: "Sync & backup" });
async function openBackup(p: Page) {
  await browse(p, "Sync & backup");
  await expect(sync(p)).toBeVisible();
}
async function choose(p: Page, buffer: Buffer) {
  const [dialog] = await Promise.all([
    p.waitForEvent("filechooser"),
    button(p, "Restore from file…").click(),
  ]);
  await dialog.setFiles({ name: "Journal.tar", mimeType: "application/x-tar", buffer });
}

test("a saved Journal opens without a hub in a new profile, including edits, a document and a photo", async ({
  app,
  browser,
}, info) => {
  test.setTimeout(45000);
  await journal(app);
  await send(app, "Before sunrise.");
  await track(app);
  await editing(app).fill("After sunrise.");
  await button(app, "Save edit").click();
  await expect(rows(app).first()).toContainText("After sunrise.");
  const date = await rows(app).first().locator("time").getAttribute("datetime");
  const words = "The boats came back 🌙 at six.";
  await create(app, "Old pier", "## Journal\n\n" + words);
  const image = await stageJetty(app);
  await send(app, "The view from the pier.");
  await expect(button(app, "View Jetty.png")).toBeEnabled();
  await input(app).fill("Private pending thought");
  await openBackup(app);
  const [dl] = await Promise.all([
    app.waitForEvent("download"),
    button(app, "Back up to file").click(),
  ]);
  expect(dl.suggestedFilename()).toMatch(/^Journal \d{4}-\d\d-\d\d\.tar$/);
  const path = info.outputPath("backup.tar");
  await dl.saveAs(path);
  const file = await readFile(path);
  expect(file.includes(Buffer.from(image, "base64"))).toBe(true);
  expect(file.includes("Private pending thought")).toBe(false);
  await button(app, "Close").click();
  await expect(input(app)).toHaveValue("Private pending thought");
  const other = await browser.newContext({ baseURL: new URL(app.url()).origin });
  try {
    const reader = await other.newPage();
    const errors: string[] = [];
    reader.on("pageerror", (e) => errors.push(e.message));
    await reader.goto("/");
    await expect(editor(reader)).toBeVisible();
    await journal(reader);
    await openBackup(reader);
    await choose(reader, file.subarray(0, 714));
    await expect(sync(reader).getByRole("alert")).toBeVisible();
    await expect(button(reader, "Restore Journal")).toHaveCount(0);
    await choose(reader, file);
    await expect(sync(reader)).toContainText("3 entries · 4 versions · 3 files");
    await button(reader, "Cancel").click();
    await expect(rows(reader)).toHaveCount(0);
    await choose(reader, file);
    // A storage interruption also uses AbortError. It is a failed restore,
    // not an explicit request to cancel one.
    for (const interruptAt of [1, 3]) {
      await reader.evaluate((at) => {
        let writes = 0;
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args) {
          const request = add.apply(this, args);
          if (this.name === "heads" && ++writes === at) {
            IDBObjectStore.prototype.add = add;
            this.transaction.abort();
          }
          return request;
        };
      }, interruptAt);
      await button(reader, "Restore Journal").click();
      await expect(sync(reader).getByRole("alert")).toContainText(/interrupt/i);
      await expect(button(reader, "Restore Journal")).toBeEnabled();
      await expect(rows(reader)).toHaveCount(0);
    }
    await button(reader, "Restore Journal").click();
    await expect(sync(reader)).toContainText("Restored");
    await expect(button(reader, "Back up to file")).toBeEnabled();
    await button(reader, "Close").click();
    await expect(rows(reader)).toHaveCount(3);
    await expect(rows(reader).first().locator("time")).toHaveAttribute("datetime", date!);
    await expect(input(reader)).toHaveValue("");
    await reader.reload();
    await expect(editor(reader)).toBeVisible();
    await journal(reader);
    await expect(rows(reader).first()).toContainText("After sunrise.");
    await expect(button(reader, "View Jetty.png")).toBeEnabled();
    await button(reader, "Edited · Entry history").click();
    await button(reader, "History").click();
    await expect(reader.getByRole("region", { name: "Entry history" })).toContainText(
      "Before sunrise.",
    );
    await button(reader, "Close").click();
    await button(reader, "Open Old pier").click();
    await expect(doc(reader)).toContainText(words);
    expect(errors).toEqual([]);
  } finally {
    await other.close();
  }
});

test("a native save that cannot be cancelled keeps cleanup errors visible", async ({ app }) => {
  await journal(app);
  await send(app, "The light changed.");
  await openBackup(app);
  await app.evaluate(() => {
    Object.defineProperty(window, "damaiNative", {
      configurable: true,
      value: {
        platform: "android",
        saveJournalBackup(
          _file: Blob,
          _name: string,
          _signal: AbortSignal,
          publishing: () => void,
        ) {
          publishing();
          return new Promise((_yes, fail) => {
            window.addEventListener(
              "test:save-failed",
              () => fail(Error("Couldn’t clear the partial backup.")),
              { once: true },
            );
          });
        },
      },
    });
  });
  await button(app, "Back up to file").click();
  await expect(sync(app)).toContainText("Saving file…");
  await expect(button(app, "Cancel")).toHaveCount(0);
  await expect(button(app, "Close")).toBeDisabled();
  await app.keyboard.press("Escape");
  await app.evaluate(() => window.dispatchEvent(new Event("damai:back", { cancelable: true })));
  await expect(sync(app)).toBeVisible();
  await key(app, "Mod+Shift+j");
  await expect(sync(app)).toBeVisible();
  await app.evaluate(() =>
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id: "journal.notes" } })),
  );
  await expect(sync(app)).toBeVisible();
  // File actions cannot switch the parked editor behind a locked backup.
  const parked = app.locator("[data-pane][data-focused]");
  const original = await parked.getAttribute("aria-label");
  const note = app.getByRole("treeitem", { name: "Weather log" });
  await note.click();
  await expect(parked).toHaveAttribute("aria-label", original!);
  await note.click({ button: "right" });
  await expect(app.getByRole("menuitem")).toHaveCount(0);
  await expect(sync(app)).toBeVisible();
  await app.evaluate(() => window.dispatchEvent(new Event("test:save-failed")));
  await expect(sync(app).getByRole("alert")).toHaveText("Couldn’t clear the partial backup.");
  await expect(button(app, "Close")).toBeEnabled();
});
