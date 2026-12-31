import { expect } from "@playwright/test";
import { addNote, editor, key, open, panes, test } from "./steps";

test("formatting immediately after a split edit cannot bisect a new emoji", async ({ app }) => {
  await addNote(app, "Glyphs", "abc");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  const left = panes(app).first().locator(".cm-content");
  const right = panes(app).last().locator(".cm-content");
  await expect(right).toBeFocused();
  await left.focus();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await key(app, "ArrowRight");
  await open(app, "Weather log");
  await right.focus();
  await key(app, "Mod+a");
  await app.keyboard.insertText("🌊bc");
  await left.focus();
  await open(app, "Glyphs");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+Shift+x");
  await app.keyboard.type("x");
  await key(app, "Mod+s");
  expect(await left.textContent()).toBe("~~x~~🌊bc");
  await app.reload();
  await expect(left).toBeVisible();
  await key(app, "Mod+e");
  await expect(left).toHaveText("~~x~~🌊bc");
  await expect(right).toHaveText("~~x~~🌊bc");
});

test("entering the source of a block cannot place the caret inside its first emoji", async ({
  app,
}) => {
  const fence = "```";
  await addNote(app, "Fence", ["abcd", fence + "🌊", "water", fence, "", "End."].join("\n"));
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  for (let i = 0; i < 4; i++) await key(app, "ArrowRight");
  await key(app, "ArrowDown");
  await key(app, "Mod+Shift+x");
  await key(app, "Mod+e");
  expect(await editor(app).locator(".cm-line").nth(1).textContent()).toBe(fence + "~~~~🌊");
});
