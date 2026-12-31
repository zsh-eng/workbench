import { expect, type Page } from "@playwright/test";
import { test } from "./library-test";
import { article } from "./sample";

const primary = "ControlOrMeta+b";
const secondary = "ControlOrMeta+Shift+b";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function paper(page: Page) {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles({
    name: "Estuary.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(article),
  });
  await page.locator(".paper-link").click();
  await expect(page.locator(".prose p").first()).toBeVisible();
}

test("library and reader shortcuts affect only their own sidebars, including Details", async ({
  page,
}) => {
  await paper(page);
  const nav = page.locator(".navigator");
  const rail = page.locator(".rail");
  await page.keyboard.press(primary);
  await expect(nav).toBeVisible();
  const toggle = button(page, "Page navigator");
  await expect(toggle).toHaveAttribute("data-keys", /B$/);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(secondary);
  await expect(rail).toBeVisible();
  await expect(nav).toBeVisible();
  await button(page, "Details").click();
  await page.keyboard.press(secondary);
  await expect(rail).toBeHidden();
  await page.keyboard.press(secondary);
  await expect(button(page, "Details")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(primary);
  await expect(nav).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(rail).toBeVisible();
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(button(page, "Hide sidebar")).toBeVisible();
  await page.keyboard.press(primary);
  await expect(button(page, "Show sidebar")).toBeVisible();
  await page.reload();
  await expect(button(page, "Show sidebar")).toHaveAttribute("data-keys", /B$/);
  await page.keyboard.press("ControlOrMeta+Shift+p");
  const query = page.getByRole("combobox", { name: "Find a command or folder" });
  await query.fill("primary sidebar");
  await page.keyboard.press(primary);
  await expect(query).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(page, "Hide sidebar")).toBeVisible();
});

test("the note stays mounted with its selection, undo and Vim state while hidden", async ({
  page,
}) => {
  await paper(page);
  await page.keyboard.press("Shift+n");
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("Morning");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press(primary);
  await expect(page.locator(".navigator")).toBeVisible();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText("Morning");
  await page.keyboard.press(secondary);
  await expect(editor).toBeHidden();
  await expect(page.locator(".writing-desk")).toHaveCount(1);
  await expect(button(page, "Resume note")).toBeVisible();
  await page.keyboard.press(secondary);
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("Evening");
  await expect(editor).toHaveText("Evening");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toHaveText("Morning");
  await button(page, "Vim mode").click();
  await expect(page.locator(".mode")).toHaveText(/normal/i);
  await page.keyboard.press(primary);
  await expect(page.locator(".navigator")).toBeHidden();
  await page.keyboard.press(secondary);
  await button(page, "Resume note").click();
  await expect(editor).toBeFocused();
  await expect(page.locator(".mode")).toHaveText(/normal/i);
  await expect(editor).toHaveText("Morning");
});

test("compact reader switches drawers and keeps the writing session", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await paper(page);
  await page.keyboard.press(secondary);
  await expect(page.locator(".rail")).toBeVisible();
  await page.keyboard.press(primary);
  await expect(page.locator(".rail")).toBeHidden();
  await expect(page.locator(".navigator")).toBeVisible();
  await page.keyboard.press("Shift+n");
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("Daybreak");
  await page.keyboard.press(primary);
  await expect(editor).toBeHidden();
  await expect(page.locator(".navigator")).toBeVisible();
  await page.keyboard.press(secondary);
  await expect(page.locator(".navigator")).toBeHidden();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText("Daybreak");
});

test("sidebar shortcuts leave an in-progress annotation comment alone", async ({ page }) => {
  await paper(page);
  await page
    .locator(".prose p")
    .first()
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
  await button(page, "Comment").click();
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  await comment.fill("Save this thought.");
  await page.keyboard.press(primary);
  await page.keyboard.press(secondary);
  await expect(comment).toBeFocused();
  await expect(comment).toHaveValue("Save this thought.");
  await expect(page.locator(".navigator,.rail")).toHaveCount(0);
});

test("quoting into a hidden note preserves its selected text across a reload", async ({ page }) => {
  await paper(page);
  await page.keyboard.press("Shift+n");
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("Keep this thought");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press(secondary);
  await expect(editor).toBeHidden();
  await page
    .locator(".prose p")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
  await button(page, "Quote in note").click();
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("A short introduction");
  await expect(editor).toContainText("Keep this thought");
  await button(page, "Save note").click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await button(page, "Highlights and notes").click();
  const entry = page.locator(".rail-entry").filter({ hasText: "Keep this thought" });
  await entry.locator(".jump").click();
  await entry.getByRole("button", { name: "Entry actions" }).click();
  await button(page, "Edit note").click();
  await expect(editor).toContainText("Keep this thought");
  await expect(editor).toContainText("A short introduction");
});
