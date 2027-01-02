import { expect, type Page } from "@playwright/test";
import { button, editor, key, run, test } from "./steps";

async function replace(page: Page, text: string) {
  await editor(page).click();
  await key(page, "Mod+a");
  await page.keyboard.insertText(text);
  await key(page, "Mod+s");
  await expect(editor(page)).toHaveText(text);
}

async function review(page: Page) {
  await replace(page, "Revision B");
  await run(page, "Restore a previous version");
  await expect(page.locator("dialog .cm-content")).toContainText("The shape of silence");
  await expect(button(page, "Restore version")).toBeEnabled();
}

test("recovery preview stays pinned when a second tab saves a newer edit", async ({
  app,
  context,
}) => {
  await review(app);
  const other = await context.newPage();
  await other.goto("/");
  await expect(editor(other)).toHaveText("Revision B");
  await replace(other, "Revision C");
  await expect(editor(app)).toHaveText("Revision C");
  await expect(app.locator("dialog .cm-content")).toContainText("The shape of silence");
  await expect(app.locator("dialog").getByRole("alert")).toContainText("This note changed");
  await expect(button(app, "Restore version")).toBeDisabled();
  await app.reload();
  await expect(editor(app)).toHaveText("Revision C");
});

test("restore immediately checkpoints what it replaces and Undo restores that text", async ({
  app,
}) => {
  await review(app);
  await button(app, "Restore version").click();
  await expect(editor(app)).toContainText("The shape of silence");
  await button(app, "Undo").click();
  await expect(editor(app)).toHaveText("Revision B");
  await run(app, "Restore a previous version");
  await expect(app.locator("dialog .cm-content")).toContainText("The shape of silence");
  await app.getByRole("dialog").getByRole("option").nth(2).click();
  await expect(app.locator("dialog .cm-content")).toHaveText("Revision B");
});
