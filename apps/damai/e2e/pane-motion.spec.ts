import { expect } from "@playwright/test";
import { addNote, editor, focus, key, panes, test } from "./steps";

test("rapid splits and focus changes keep pane edges and title controls fixed", async ({ app }) => {
  await key(app, "Mod+Backslash");
  await key(app, "Mod+Shift+Backslash");
  await key(app, "Mod+Alt+ArrowLeft");
  await key(app, "Mod+Alt+ArrowRight");
  await expect(panes(app)).toHaveCount(3);
  await expect(focus(app)).toHaveCount(1);
  const handle = focus(app).getByRole("button", { name: "Pane actions" });
  await handle.click();
  const menu = app.getByRole("menu");
  await expect(menu).toBeVisible();
  const button = (await handle.boundingBox())!;
  const panel = (await menu.boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height - 1);
  await key(app, "Escape");

  const geometry = () =>
    panes(app).evaluateAll((nodes) =>
      nodes.map((node) => {
        const pane = node.getBoundingClientRect();
        const title = node.querySelector('[aria-label="Pane actions"]')!.getBoundingClientRect();
        return [pane.x, pane.y, pane.width, pane.height, title.x, title.y];
      }),
    );
  const initial = await geometry();
  await key(app, "Mod+Alt+ArrowLeft");
  await expect(editor(app)).toBeFocused();
  await expect(panes(app).first()).toHaveAttribute("aria-current", "true");
  expect(await geometry()).toEqual(initial);
  const [left, upper, lower] = initial;
  expect(upper[0] - left[0] - left[2]).toBe(1);
  expect(lower[1] - upper[1] - upper[3]).toBe(1);
  for (const name of ["Resize columns", "Resize rows"]) {
    const seam = app.getByRole("separator", { name });
    const dimensions = await seam.evaluate((node) => {
      const vertical = node.getAttribute("aria-orientation") === "vertical";
      const { width, height } = node.getBoundingClientRect();
      const rule = getComputedStyle(node, "::after");
      return [vertical ? width : height, vertical ? rule.width : rule.height];
    });
    expect(dimensions).toEqual([11, "1px"]);
  }
  await app.emulateMedia({ reducedMotion: "reduce" });
  await key(app, "Mod+Shift+m");
  await expect(panes(app)).toHaveCount(1);
  await key(app, "Mod+Shift+m");
  await expect(panes(app)).toHaveCount(3);
  expect(await geometry()).toEqual(initial);
  const moving = await panes(app).evaluateAll((nodes) =>
    nodes.some((node) => node.getAnimations({ subtree: true }).some((a) => a.id === "damai-pane")),
  );
  expect(moving).toBe(false);
  await key(app, "Mod+w");
  await key(app, "Mod+w");
  await expect(panes(app)).toHaveCount(1);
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
