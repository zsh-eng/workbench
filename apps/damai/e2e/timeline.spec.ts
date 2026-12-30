import { expect } from "@playwright/test";
import { button, editor, key, run, test } from "./steps";

test("time travel displays actual Loro changes and leaves the live note and undo stack untouched", async ({
  app,
}) => {
  const first = "Water at the jetty",
    latest = "Salt in the air";
  for (const text of [first, latest]) {
    await editor(app).click();
    await key(app, "Mod+a");
    await app.keyboard.insertText(text);
    await key(app, "Mod+s");
    await expect(editor(app)).toHaveText(text);
    await app.waitForTimeout(220);
  }
  await run(app, "Version history");
  const sheet = app.getByRole("dialog", { name: "Version history" });
  const list = sheet.getByRole("listbox", { name: "Versions" });
  const rows = list.getByRole("option");
  const preview = sheet.locator(".cm-content");
  await expect(list).toBeVisible();
  await expect(list).toBeFocused();
  await expect(rows.nth(2)).toBeVisible();
  await expect(preview).toHaveText(latest);
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  await expect(rows.first()).toHaveAccessibleName(/\d\d:\d\d:\d\d/);
  const left = await preview.boundingBox(),
    right = await list.boundingBox();
  expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
  await expect(sheet.getByRole("button", { name: /restore/i })).toHaveCount(0);
  await expect(preview).toHaveAttribute("contenteditable", "false");
  await list.press("ArrowDown");
  await expect(preview).toHaveText(first);
  await expect(editor(app)).toHaveText(latest);
  await list.press("End");
  await expect(preview).toContainText("The shape of silence");
  await list.press("Home");
  await expect(preview).toHaveText(latest);
  await list.press("ArrowDown");
  await expect(preview).toHaveText(first);
  await key(app, "Escape");
  await expect(sheet).toHaveCount(0);
  await expect(editor(app)).toHaveText(latest);
  await editor(app).click();
  await key(app, "Mod+z");
  await expect(editor(app)).toHaveText(first);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("the sample waveform scrubs through drafts without adding a revision", async ({ app }) => {
    const edit = editor(app);
    const before = await edit.innerText();
    const open = async () => {
      await button(app, "Pane actions").tap();
      await app.getByRole("menuitem", { name: "Version history", exact: true }).tap();
      await expect(app.getByRole("slider")).toHaveAttribute("aria-valuenow", "12");
    };
    await open();
    const sheet = app.getByRole("dialog", { name: "Version history" });
    const track = sheet.getByRole("slider"),
      preview = sheet.locator(".cm-content");
    await track.tap({ position: { x: 5, y: 28 } });
    await expect(track).toHaveAttribute("aria-valuenow", "1");
    await expect(preview).toContainText("Pool 3, falling tide");
    await expect(button(app, "Earlier version")).toBeDisabled();
    await button(app, "Later version").tap();
    await expect(track).toHaveAttribute("aria-valuetext", /Draft 02/);
    await expect(preview).toContainText("eyes shut");
    await app.setViewportSize({ width: 320, height: 568 });
    expect(await sheet.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
    await button(app, "Close version history").tap();
    await expect(app.locator("dialog")).toHaveCount(0);
    expect(await edit.innerText()).toBe(before);
    await app.reload();
    await expect(edit).toBeVisible();
    await open();
    await expect(preview).toContainText("The shape of silence");
    await expect(sheet.getByText("Fieldwork sample")).toHaveCount(0);
  });
});
