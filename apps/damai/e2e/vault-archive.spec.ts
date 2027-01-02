import { expect } from "@playwright/test";
import { test, key, button, addNote, open, editor } from "./steps";

test("a full backup restores into a new vault without replacing later edits", async ({ app }) => {
  const vaults = async () => {
    await key(app, "Mod+,");
    await app
      .getByRole("navigation", { name: "Preferences" })
      .getByRole("button", { name: "Vaults" })
      .click();
  };
  await addNote(app, "Original", "Retain this");
  const source = app.url();
  await vaults();
  const [download] = await Promise.all([
    app.waitForEvent("download"),
    button(app, "Back up").click(),
  ]);
  const path = await download.path();
  await expect(editor(app)).toBeVisible();
  await editor(app).focus();
  await key(app, "Mod+ArrowDown");
  await app.keyboard.insertText(" plus later edits");
  await key(app, "Mod+s");
  await vaults();
  const [choose] = await Promise.all([
    app.waitForEvent("filechooser"),
    button(app, "Restore copy").click(),
  ]);
  await choose.setFiles(path);
  await app.waitForURL("**/?vault=*");
  expect(app.url()).not.toBe(source);
  await expect(editor(app)).toBeVisible();
  await open(app, "Original");
  await expect(editor(app)).toContainText("Retain this");
  await expect(editor(app)).not.toContainText("later edits");
  await app.goto(new URL("/?vault=sample", source).href);
  await expect(editor(app)).toBeVisible();
  await open(app, "Original");
  await expect(editor(app)).toContainText("later edits");
});
