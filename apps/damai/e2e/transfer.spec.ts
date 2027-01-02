import { expect } from "@playwright/test";
import { pasteMarkdown } from "../../../packages/markdown-editor/test/edits";
import { addNote, editor, button, key, run, test } from "./steps";

test("a pending import stays in its vault and a cancelled batch retains only completed files", async ({
  app,
}) => {
  const url = app.url();
  await app.evaluate(() => {
    window.damaiNative = {
      platform: "macos",
      async *pickFileBatches(signal) {
        yield [new File(["First batch"], "First.md")];
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          else signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        yield [new File(["Do not import"], "Second.md")];
      },
      async saveBlob() {
        return false;
      },
    };
  });
  await run(app, "Open files");
  await expect(app.getByText("Importing 1", { exact: true })).toBeVisible();
  await run(app, "New vault");
  await app.getByRole("textbox", { name: "New vault" }).fill("Other");
  await key(app, "Enter");
  await expect(app.getByText("Finish the file transfer before switching vaults.")).toBeVisible();
  expect(app.url()).toBe(url);
  await key(app, "Escape");
  await button(app, "Cancel").click();
  await expect(app.getByText("Import stopped. Kept 1 file.")).toBeVisible();
  await expect(app.getByRole("treeitem", { name: "First", exact: true })).toBeVisible();
  await expect(app.getByRole("treeitem", { name: "Second", exact: true })).toHaveCount(0);
  await run(app, "New vault");
  await app.getByRole("textbox", { name: "New vault" }).fill("Other");
  await Promise.all([app.waitForURL("**/?vault=*"), key(app, "Enter")]);
  await expect(app.getByRole("treeitem", { name: "First", exact: true })).toHaveCount(0);
});

test("cancelling an export reaches the native writer", async ({ app }) => {
  await app.evaluate(() => {
    window.damaiNative = {
      platform: "macos",
      async saveBlob(_data, _name, signal) {
        document.body.dataset.writing = "yes";
        await new Promise<void>((resolve) =>
          signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        document.body.dataset.writing = "stopped";
        signal?.throwIfAborted();
        return true;
      },
    };
  });
  await key(app, "Mod+Shift+e");
  await expect(app.locator("body")).toHaveAttribute("data-writing", "yes");
  await button(app, "Cancel").click();
  await expect(app.locator("body")).toHaveAttribute("data-writing", "stopped");
  await expect(button(app, "Cancel")).toHaveCount(0);
  await expect(app.getByText("Vault exported")).toHaveCount(0);
});

test("export warns before writing and keeps the report after a successful save", async ({
  app,
}) => {
  await addNote(app, "Archive", "Before");
  await editor(app).evaluate(pasteMarkdown, "\0After");
  await key(app, "Mod+s");
  await app.evaluate(() => {
    window.damaiNative = {
      platform: "macos",
      async saveBlob(blob, name) {
        document.body.dataset.zip = name + " " + blob.size;
        return true;
      },
    };
  });
  await key(app, "Mod+Shift+e");
  const report = app.getByRole("complementary", { name: "Transfers" });
  await expect(report).toContainText("Archive.md (contains null characters)");
  await expect(app.locator("body")).not.toHaveAttribute("data-zip");
  await expect(app.locator("dialog[open]")).toHaveCount(0);
  await button(app, "Save ZIP anyway").click();
  await expect(app.locator("body")).toHaveAttribute("data-zip", /\.zip [1-9]/);
  await expect(report).toContainText("Archive.md");

  // A persisted review must not bypass a later plugin opt-out.
  await key(app, "Escape");
  await key(app, "Mod+,");
  await button(app, "Plugins").click();
  const zip = app.getByRole("switch", { name: "ZIP export" });
  await zip.click();
  await expect(zip).toHaveAttribute("aria-checked", "false");
  await key(app, "Escape");
  await app.evaluate(() => delete document.body.dataset.zip);
  await button(app, "Vault menu").first().click();
  await app.getByRole("menuitem", { name: "ZIP export review" }).click();
  await button(app, "Save ZIP anyway").click();
  await expect(zip).toHaveAttribute("aria-checked", "false");
  await expect(app.locator("body")).not.toHaveAttribute("data-zip");
});
