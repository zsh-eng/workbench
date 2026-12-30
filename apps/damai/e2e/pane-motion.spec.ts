import { expect } from "@playwright/test";
import { addNote, editor, focus, key, panes, test } from "./steps";

test("rapid splits and focus changes leave one frame aligned with the active pane", async ({
  app,
}) => {
  await key(app, "Mod+Backslash");
  await key(app, "Mod+Shift+Backslash");
  await key(app, "Mod+Alt+ArrowLeft");
  await key(app, "Mod+Alt+ArrowRight");
  await expect(panes(app)).toHaveCount(3);
  const frame = app.locator('[data-pane-frame="active"]');
  const handle = focus(app).getByRole("button", { name: "Pane actions" });
  await handle.click();
  const menu = app.getByRole("menu");
  await expect(menu).toBeVisible();
  const button = (await handle.boundingBox())!;
  const panel = (await menu.boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height - 1);
  await expect(frame).toHaveCount(1);
  expect(await frame.boundingBox()).toEqual(await focus(app).boundingBox());
  await key(app, "Escape");

  await app.emulateMedia({ reducedMotion: "reduce" });
  await key(app, "Mod+Alt+ArrowLeft");
  await expect(editor(app)).toBeFocused();
  expect(await frame.boundingBox()).toEqual(await focus(app).boundingBox());
  expect(await frame.evaluate((node) => node.getAnimations().length)).toBe(0);
  await key(app, "Mod+Shift+m");
  await expect(frame).toHaveCount(0);
  await expect(app.locator('[data-pane-frame="idle"]')).toHaveCSS("opacity", "0");
  await key(app, "Mod+Shift+m");
  await key(app, "Mod+w");
  await key(app, "Mod+w");
  await expect(panes(app)).toHaveCount(1);
  await expect(frame).toHaveCount(0);
});

test("dragging keeps a visible caret on screen without taking a reader back to it", async ({
  app,
}) => {
  await addNote(
    app,
    "Coastline",
    Array.from(
      { length: 34 },
      (_, i) =>
        "Paragraph " +
        i +
        ". The water ran smooth beyond the reach of the tide, with a few hard gusts from across the island.",
    ).join("\n\n"),
  );
  const caret = focus(app).locator(".cm-cursor-primary").first();
  await expect(caret).toBeInViewport({ ratio: 0.95 });
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();
  await expect(caret).toBeInViewport({ ratio: 0.95 });
  const seam = app.getByRole("separator", { name: "Resize columns" });
  const { x, y, width, height } = (await seam.boundingBox())!;
  const start = x + width / 2,
    top = y + height / 2;
  await app.mouse.move(start, top);
  await app.mouse.down();
  await app.mouse.move(start + 209, top, { steps: 12 });
  await expect(caret).toBeInViewport({ ratio: 0.95 });
  await app.mouse.up();
  await expect(caret).toBeInViewport({ ratio: 0.95 });
  await key(app, "Mod+Shift+Backslash");
  await expect(panes(app)).toHaveCount(3);
  await expect(caret).toBeInViewport({ ratio: 0.95 });
  await key(app, "Mod+w");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();

  const page = focus(app).locator(".cm-scroller");
  await page.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect(caret).not.toBeInViewport();
  await app.mouse.down();
  await app.mouse.move(start, top, { steps: 12 });
  await app.mouse.up();
  await expect.poll(() => page.evaluate((node) => node.scrollTop)).toBeLessThan(4);
});
