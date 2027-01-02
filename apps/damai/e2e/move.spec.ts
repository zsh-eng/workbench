import { expect, type Page } from "@playwright/test";
import { addNote, button, editor, focus, key, panes, run, test } from "./steps";

const search = (p: Page) => p.getByRole("combobox", { name: "Search folders" });
const move = (p: Page) => p.getByRole("dialog", { name: "Move to folder" });
const links = (p: Page) => move(p).getByRole("checkbox", { name: "Update links to this file" });

test("folder search ranks full paths, marks accents, creates nested folders and returns to root", async ({
  app,
}) => {
  await addNote(app, "Café/Ideas/Checklist", "Items");
  await addNote(app, "Map", "Coordinates");
  await run(app, "Move to folder");
  await expect(search(app)).toBeFocused();
  await search(app).fill("Ideas");
  await expect(app.getByRole("option", { selected: true })).toHaveAccessibleName("Ideas");
  await search(app).fill("cafe ide");
  const hit = app.getByRole("option", { name: "Café/Ideas", exact: true });
  await expect(hit).toHaveAttribute("aria-selected", "true");
  await expect(hit.locator("mark")).toHaveText(["Café", "Ide"]);
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Café/Ideas/Map.md");
  await run(app, "Move to folder");
  await search(app).fill("Surveys/June");
  await app.getByRole("option", { name: "Create folder Surveys/June" }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Surveys/June/Map.md");
  await run(app, "Move to folder");
  await app.getByRole("option", { name: "Vault root", exact: true }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Map.md");
  await expect(editor(app)).toHaveText("Coordinates");
});

test("folder search remembers an interrupted move in its split and leaves the other file alone", async ({
  app,
}) => {
  await addNote(app, "Left", "Alpha");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await addNote(app, "Right", "Beta");
  await run(app, "Move to folder");
  await search(app).fill("Coast/New");
  await links(app).uncheck();
  await expect(move(app)).toContainText("Links may break.");
  await app.mouse.click(10, 10);
  await expect(move(app)).toHaveCount(0);
  await panes(app).first().locator(".cm-content").click();
  await run(app, "Move to folder");
  await expect(search(app)).toHaveValue("");
  await expect(links(app)).toBeChecked();
  await key(app, "Escape");
  await panes(app).last().locator(".cm-content").click();
  await run(app, "Move to folder");
  await expect(search(app)).toHaveValue("Coast/New");
  await expect(links(app)).not.toBeChecked();
  await search(app).press("Enter");
  await expect(panes(app).last()).toHaveAttribute("aria-label", "Coast/New/Right.md");
  await expect(panes(app).first()).toHaveAttribute("aria-label", "Left.md");
});

test("folder search keeps invalid paths and conflicts editable and cancels with Escape", async ({
  app,
}) => {
  await addNote(app, "Ideas/Log", "Original");
  await addNote(app, "Log", "Separate");
  await run(app, "Move to folder");
  await search(app).fill("../Outside");
  await key(app, "Enter");
  await expect(move(app).getByRole("alert")).toContainText("relative path");
  await search(app).fill("Ideas");
  await key(app, "Enter");
  await expect(move(app).getByRole("alert")).toContainText("already uses");
  await key(app, "Escape");
  await expect(focus(app)).toHaveAttribute("aria-label", "Log.md");
  await run(app, "Move to folder");
  await expect(search(app)).toHaveValue("");
});

test("folder search follows keyboard selection through a scrolling list", async ({ app }) => {
  await app.locator("#pick-files").setInputFiles(
    Array.from({ length: 85 }, (_, i) => ({
      name: "Library/Shelf " + (i + 1) + "/Log.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("" + i),
    })),
  );
  await expect(app.getByText("85 files imported")).toBeVisible();
  await run(app, "Move to folder");
  await search(app).fill("shelf");
  await key(app, "PageDown");
  await key(app, "PageDown");
  const active = app.getByRole("option", { selected: true });
  await expect(active).toBeInViewport({ ratio: 1 });
  await expect(active).toContainText("Shelf");
  await key(app, "ArrowUp");
  await expect(active).toBeInViewport({ ratio: 1 });
  await expect(search(app)).toBeFocused();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("folder search fills the phone screen and moves on a single tap", async ({ app }) => {
    await button(app, "Pane actions").tap();
    await app.getByRole("menuitem", { name: "Move to folder", exact: true }).tap();
    await expect(move(app)).toHaveCSS("width", "390px");
    await search(app).fill("Ide");
    const row = app.getByRole("option", { name: "Ideas", exact: true });
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await row.tap();
    await expect(focus(app)).toHaveAttribute("aria-label", "Ideas/The shape of silence.md");
  });
});
