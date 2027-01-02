import { expect } from "@playwright/test";
import { addNote, editor, focus, key, panes, run, test } from "./steps";

test("equal columns, Option-W consumes the Mac character, and Settings toggles from Plugins", async ({
  app,
}) => {
  await addNote(app, "Pane", "Original");
  await key(app, "Mod+Backslash");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(3);
  await expect
    .poll(() =>
      panes(app).evaluateAll((nodes) => {
        const widths = nodes.map((n) => n.getBoundingClientRect().width);
        return Math.max(...widths) - Math.min(...widths);
      }),
    )
    .toBeLessThanOrEqual(1);
  await key(app, "Mod+,");
  const settings = app.getByRole("complementary", { name: "Settings" });
  await settings.getByRole("button", { name: "Plugins", exact: true }).click();
  await settings.getByRole("textbox", { name: "Search plugins" }).focus();
  await key(app, "Mod+,");
  await expect(settings).toHaveCount(0);
  await editor(app).focus();
  expect(
    await editor(app).evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyW",
          key: "∑",
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
  ).toBe(false);
  await expect(panes(app)).toHaveCount(2);
  await key(app, "Alt+w");
  await expect(panes(app)).toHaveCount(1);
  await expect(editor(app)).toHaveText("Original");
});

test("typing moves through the first frame and a wheel scroll immediately settles the caret", async ({
  app,
}) => {
  await addNote(app, "Typing", "Writing");
  const caret = focus(app).locator(".cm-cursor.cm-cursor-primary");
  await editor(app).focus();
  await caret.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      if (this.matches(".cm-cursor.cm-cursor-primary")) {
        a.pause();
        a.currentTime = 0;
        this.setAttribute("data-started", "true");
      }
      return a;
    };
  });
  await app.keyboard.type("m");
  await expect(caret).toHaveAttribute("data-started", "true");
  const progress = await caret.evaluate((el) => {
    const flight = el.getAnimations()[0];
    const x = () => new DOMMatrix(getComputedStyle(el).transform).m41;
    const before = x();
    flight.currentTime = 1000 / 60;
    return 1 - x() / before;
  });
  expect(progress).toBeGreaterThan(0.25);
  expect(progress).toBeLessThan(0.65);
  await editor(app).dispatchEvent("wheel", { deltaY: 50 });
  await expect.poll(() => caret.evaluate((el) => el.getAnimations().length)).toBe(0);
  await expect(caret).toHaveCSS("transform", "none");
});

test("Vim n and N animate to offscreen matches and stop on manual scroll", async ({ app }) => {
  await addNote(app, "Matches", "start\nword\n" + "another line\n".repeat(100) + "WORD\nend");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg0/");
  await app.getByRole("textbox", { name: "Search forward" }).fill("word");
  await key(app, "Enter");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toHaveText("w");
  await block.evaluate((el) => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      if (this.matches(".cm-fat-cursor.cm-cursor-primary")) {
        a.pause();
        a.currentTime = 0;
        this.setAttribute(
          "data-direction",
          String(Math.sign(new DOMMatrix(getComputedStyle(this).transform).m42)),
        );
      }
      return a;
    };
    el.removeAttribute("data-direction");
  });
  for (const [motion, glyph, dir] of [
    ["n", "W", "-1"],
    ["N", "w", "1"],
  ]) {
    await app.keyboard.type(motion);
    await expect(block).toHaveText(glyph);
    await expect(block).toHaveAttribute("data-direction", dir);
    await expect(block).toBeInViewport();
    await editor(app).dispatchEvent("wheel", { deltaY: 80 });
    await expect(block).toHaveCSS("transform", "none");
    await expect(block).toBeInViewport();
  }
});

test("typing through a wrap keeps the caret attached during automatic scroll", async ({ app }) => {
  await addNote(app, "Wrapping", "Body text.\n".repeat(120) + "Last line ");
  const scroller = focus(app).locator(".cm-scroller").first();
  const caret = focus(app).locator(".cm-cursor.cm-cursor-primary");
  await expect(caret).toBeVisible();
  const before = await caret.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
    const parent = el.closest(".cm-scroller")!;
    parent.scrollTop +=
      el.getBoundingClientRect().bottom - parent.getBoundingClientRect().bottom + 2;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      if (this.matches(".cm-cursor.cm-cursor-primary")) {
        a.pause();
        a.currentTime = 1000 / 60;
      }
      return a;
    };
    return parent.scrollTop;
  });
  await expect(caret).toBeInViewport();
  await app.keyboard.insertText("mm ".repeat(26));
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
  await expect
    .poll(() => caret.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m42))
    .toBeLessThan(-1);
  await editor(app).dispatchEvent("wheel", { deltaY: 20 });
  await expect(caret).toHaveCSS("transform", "none");
  await expect(caret).toBeInViewport();
});
