import { expect } from "@playwright/test";
import { addNote, editor, focus, key, open, panes, test } from "./steps";

test("rapid splits and focus changes keep pane edges and title controls fixed", async ({ app }) => {
  await key(app, "Mod+Backslash");
  await key(app, "Mod+Shift+Backslash");
  await key(app, "Alt+h");
  await key(app, "Alt+l");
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
  await key(app, "Alt+h");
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

test("split focus stays square and inside every edge after a resize", async ({ app }) => {
  await key(app, "Mod+Backslash");
  await key(app, "Mod+Shift+Backslash");
  await expect(panes(app)).toHaveCount(3);

  for (const [width, height] of [
    [1219, 803],
    [1380, 850],
  ]) {
    await app.setViewportSize({ width, height });
    for (const i of [2, 1, 0]) {
      const pane = panes(app).nth(i);
      await pane.click({ position: { x: 16, y: 71 } });
      await expect(pane).toHaveAttribute("aria-current", "true");
      await expect(panes(app).and(app.locator('[aria-current="true"]'))).toHaveCount(1);
      await expect
        .poll(() =>
          pane.evaluate((node) => {
            const box = node.getBoundingClientRect();
            const stage = node.parentElement!.getBoundingClientRect();
            const frame = getComputedStyle(node, "::after");
            return {
              visible:
                box.left >= stage.left &&
                box.top >= stage.top &&
                box.right <= Math.min(innerWidth, stage.right) &&
                box.bottom <= Math.min(innerHeight, stage.bottom),
              edges: [frame.top, frame.right, frame.bottom, frame.left],
              stroke: [
                frame.borderTopWidth,
                frame.borderRightWidth,
                frame.borderBottomWidth,
                frame.borderLeftWidth,
              ],
              radius: frame.borderTopRightRadius,
              pointer: frame.pointerEvents,
            };
          }),
        )
        .toEqual({
          visible: true,
          edges: ["0px", "0px", "0px", "0px"],
          stroke: ["1px", "1px", "1px", "1px"],
          radius: "0px",
          pointer: "none",
        });
    }
  }
  await key(app, "Mod+Shift+m");
  await expect(panes(app)).toHaveCount(1);
  await expect(focus(app)).not.toHaveAttribute("aria-current", "true");
});

test("rail toggles act on the selected pane even when their icons are in another pane", async ({
  app,
}) => {
  await key(app, "Mod+Backslash");
  await open(app, "A pocket atlas");
  const left = panes(app).first();
  const right = panes(app).last();
  const writing = left.locator(".cm-content");
  await writing.focus();
  await expect(left).toHaveAttribute("aria-current", "true");
  const details = app.getByRole("complementary", { name: "Note details" });
  const toggle = right.getByRole("button", { name: "Note details" });
  await toggle.locator("svg").click();
  await expect(left).toHaveAttribute("aria-current", "true");
  await expect(writing).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const first = details.getByRole("button", { name: "The shape of silence", exact: true });
  const second = details.getByRole("button", { name: "A pocket atlas", exact: true });
  await details.getByRole("button", { name: "Outline", exact: true }).click();
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  await toggle.focus();
  await key(app, "Enter");
  await expect(details).toBeHidden();
  await expect(left).toHaveAttribute("aria-current", "true");
  await key(app, "Mod+b");
  await right.locator(".cm-content").focus();
  await left.getByRole("button", { name: "Show sidebar" }).click();
  await expect(right).toHaveAttribute("aria-current", "true");
  await expect(right.locator(".cm-content")).toBeFocused();
  await toggle.click();
  await expect(second).toBeVisible();
  await writing.focus();
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
});

test("a shared outline targets the exact heading through unsaved edits and a pane switch", async ({
  app,
}) => {
  const body = "# Coast\n\n## Tide\n\nFirst\n\n## Tide\n\nSecond";
  await addNote(app, "Navigation", body);
  await key(app, "Mod+Backslash");
  const left = panes(app).first().locator(".cm-content");
  const right = panes(app).last().locator(".cm-content");
  await left.focus();
  await panes(app).last().getByRole("button", { name: "Note details", exact: true }).click();
  const panel = app.getByRole("complementary", { name: "Note details" });
  await panel.getByRole("button", { name: "Outline", exact: true }).click();
  const rows = panel.getByRole("button", { name: "Tide", exact: true });
  await expect(rows).toHaveCount(2);

  // Stall the checkpoint, then the first draft validation. Keep the real
  // editor, mirrored changes, index and draft journal running throughout.
  const gate = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let save: (() => void) | undefined;
    let verify: (() => void) | undefined;
    let hold = true;
    let validated = false;
    Worker.prototype.postMessage = function (message, ...args) {
      const send = () => Reflect.apply(post, this, [message, ...args]);
      if (!save && message.base && message.text?.startsWith("🐚")) save = send;
      else if (hold && message.type === "draftHeadings") {
        hold = false;
        this.addEventListener("message", function receive(e) {
          if (e.data.request !== message.request) return;
          validated = true;
          this.removeEventListener("message", receive);
        });
        verify = send;
      } else send();
    };
    return {
      saving: () => !!save,
      waiting: () => !!verify,
      verify: () => verify!(),
      validated: () => validated,
      restore: () => {
        Worker.prototype.postMessage = post;
        save!();
      },
    };
  });
  await left.focus();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("🐚 along the water\n\n");
  await expect.poll(() => gate.evaluate((job) => job.saving())).toBe(true);
  await rows.last().click();
  await expect.poll(() => gate.evaluate((job) => job.waiting())).toBe(true);
  await right.focus();
  await gate.evaluate((job) => job.verify());
  await expect.poll(() => gate.evaluate((job) => job.validated())).toBe(true);
  await expect(right).toBeFocused();
  await expect(app.locator(".dm-pulse")).toHaveCount(0);

  await left.focus();
  await rows.last().click();
  await expect(left).toBeFocused();
  const heading = left.locator(".cm-line").filter({ has: app.locator(".dm-pulse") });
  await expect(heading).toContainText("Tide");
  await expect(heading.locator("xpath=following-sibling::*[normalize-space()][1]")).toHaveText(
    "Second",
  );
  await expect(right.locator(".dm-pulse")).toHaveCount(0);

  // The heading characters all survive this edit but now live in a fence.
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("~~~\n");
  await rows.first().click();
  await expect(app.getByText("This heading changed.", { exact: true })).toBeVisible();
  await expect(panes(app)).toHaveCount(2);
  await gate.evaluate((job) => job.restore());
  await expect(rows).toHaveCount(0);
});
