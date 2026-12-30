import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function write(page: Page) {
  await page.goto("/");
  await button(page, "New note").click();
  const note = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(note).toBeFocused();
  return note;
}

test("a heading starts at Space and inline syntax belongs to the focused token", async ({
  page,
}) => {
  const note = await write(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.keyboard.type("##");
  await expect(note.getByRole("heading")).toHaveCount(0);
  await page.keyboard.type(" ");
  const heading = note.getByRole("heading", { level: 2 });
  const marker = heading.locator(".cm-md-marker");
  await expect(marker).toHaveText("##");
  const text =
    'A quiet morning by the old lighthouse\n\n[Draft] **Still water**, *rain*, [the shore](https://example.org "Tide").\n\nEnd';
  await page.keyboard.insertText(text);
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await expect(marker).toHaveCSS("opacity", "0");
  const geometry = () =>
    heading.evaluate((row) => {
      const range = document.createRange();
      range.selectNodeContents(row.lastChild!);
      return [...range.getClientRects()].map((rect) => [rect.x, rect.y]);
    });
  const resting = await geometry();
  expect(resting.length).toBeGreaterThan(1);
  await heading.click();
  await expect(marker).toHaveCSS("opacity", "1");
  await expect(marker).toHaveCSS(
    "font-size",
    await heading.evaluate((row) => getComputedStyle(row).fontSize),
  );
  expect((await marker.boundingBox())!.x).toBeGreaterThan(1);
  expect(await geometry()).toEqual(resting);
  const link = note.locator(".live-link");
  await expect(link).toHaveText("the shore");
  await expect(link).toHaveAttribute("title", "https://example.org");
  await note.locator(".live-strong").click();
  await expect(note).toContainText("[Draft] **Still water**, rain, the shore.");
  await link.click();
  await expect(note).toContainText(
    '[Draft] Still water, rain, [the shore](https://example.org "Tide").',
  );
  await note.blur();
  await expect(note).toContainText("[Draft] Still water, rain, the shore.");
  await button(page, "Editor options").click();
  await button(page, "Source mode").click();
  await expect(note.locator(".cm-md-marker")).toHaveCount(0);
  expect((await note.locator(".cm-line").allTextContents()).join("\n")).toBe("## " + text);
});

test("Vim can edit the first dash of a task and undo without disturbing its label", async ({
  page,
}) => {
  const note = await write(page);
  const lines = [
    "# Fieldwork",
    "",
    "- [ ] Bring the spare microphone",
    "  - [x] Check the battery",
    "",
    "Done.",
  ];
  await page.keyboard.insertText(lines.join("\n"));
  await button(page, "Vim mode").click();
  await page.keyboard.type("gg0");
  const block = page.locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toHaveText("#");
  await expect(block).toHaveCSS(
    "font-size",
    await note.getByRole("heading").evaluate((row) => getComputedStyle(row).fontSize),
  );
  await page.keyboard.type("2j0");
  await expect(block).toHaveText("-");
  await expect(note.locator(".cm-md-task-source")).toHaveText("- [ ]");
  await page.keyboard.type("3lrx$");
  await expect(note.locator(".live-task").first()).toBeChecked();
  await page.keyboard.type("ugg0");
  const task = note.locator(".live-task").first();
  await expect(task).not.toBeChecked();
  await task.click();
  await expect(task).toBeChecked();
  await button(page, "Editor options").click();
  await button(page, "Source mode").click();
  lines[2] = "- [x] Bring the spare microphone";
  expect(await note.locator(".cm-line").allTextContents()).toEqual(lines);
});
