import { expect } from "@playwright/test";
import { addNote, editor, focus, key, run, test } from "./steps";

test("Vim keeps whole glyphs and the focused selection follows the editor theme", async ({
  app,
}) => {
  await addNote(app, "Weather", "🏔️ Lake\nE\u0301tang");
  await run(app, "Turn Vim on");
  await editor(app).click();
  await key(app, "Escape");
  await app.keyboard.type("gg0");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toHaveText("🏔️");
  await key(app, "j");
  await expect(block).toHaveText("E\u0301");
  await app.keyboard.type("vll");

  for (const colorScheme of ["light", "dark"] as const) {
    await app.emulateMedia({ colorScheme });
    const colors = await focus(app).evaluate((pane) => {
      // Resolve light-dark() and the app's tokens in the pane's own context.
      const swatch = pane.appendChild(document.createElement("span"));
      const resolve = (name: string) => {
        swatch.style.color = "var(--editor-" + name + ")";
        return getComputedStyle(swatch).color;
      };
      const result = [resolve("caret"), resolve("on-caret"), resolve("selection")];
      swatch.remove();
      return result;
    });
    expect(new Set(colors).size).toBe(3);
    await expect(block).toHaveCSS("background-color", colors[0]);
    await expect(block).toHaveCSS("color", colors[1]);
    await expect(focus(app).locator(".cm-vimCursorLayer")).toHaveCSS("mix-blend-mode", "normal");
    await expect(focus(app).locator(".cm-selectionBackground").first()).toHaveCSS(
      "background-color",
      colors[2],
    );
  }

  await key(app, "Escape");
  await editor(app).blur();
  await expect(block).toBeHidden();
  await editor(app).focus();
  await expect(block).toBeVisible();
});

test("Vim takes the first motion after reload and returning from Journal without a click", async ({
  app,
}) => {
  await addNote(app, "Keel", "First\nSecond\nThird");
  await key(app, "Mod+Backslash");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg0j");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toHaveText("S");
  await app.reload();
  await expect(editor(app)).toBeFocused();
  await expect(block).toBeVisible();
  await expect(block).toHaveText("S");
  await key(app, "j");
  await expect(block).toHaveText("T");
  await app
    .getByRole("complementary", { name: "Files" })
    .getByRole("button", { name: "Journal", exact: true })
    .click();
  await app.getByRole("button", { name: "Back to Notes" }).click();
  await expect(editor(app)).toBeFocused();
  await expect(block).toBeVisible();
  await key(app, "k");
  await expect(block).toHaveText("S");
  await key(app, "i");
  await expect(focus(app).locator(".cm-cursor.cm-cursor-primary")).toBeVisible();
});

test("enabling Vim from Settings before clicking a note starts normal mode", async ({ app }) => {
  await key(app, "Mod+,");
  const dialog = app.getByRole("complementary", { name: "Settings" });
  await dialog.getByRole("button", { name: "Editor", exact: true }).click();
  await dialog.getByRole("switch", { name: "Vim keys" }).click();
  await key(app, "Escape");
  await expect(editor(app)).toBeFocused();
  await expect(focus(app).locator(".cm-fat-cursor.cm-cursor-primary")).toBeVisible();
  await key(app, "i");
  await expect(focus(app).locator('[aria-label="Vim mode"]')).toHaveAttribute(
    "data-mode",
    "insert",
  );
});

test("Vim blocks traverse intermediate positions on line, word and find motions", async ({
  app,
}) => {
  await addNote(app, "Motion", "Before one\nBelow the waterline\nAfter");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg0");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toHaveText("B");
  await block.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      if (this.matches(".cm-fat-cursor.cm-cursor-primary")) {
        a.pause();
        a.currentTime = 0;
        this.setAttribute("data-motion", "paused");
      }
      return a;
    };
  });
  for (const [keys, axis] of [
    ["j", "top"],
    ["ft", "left"],
    ["w", "left"],
    ["k", "top"],
  ] as const) {
    const start = await block.evaluate((el, axis) => el.getBoundingClientRect()[axis], axis);
    await app.keyboard.type(keys);
    await expect(block).toHaveAttribute("data-motion", "paused");
    // Sample the actual block bounds against a deterministic 60 Hz clock.
    const [first, second, third, last] = await block.evaluate((el, axis) => {
      const a = el.getAnimations().find((a) => a.playState === "paused")!;
      const sample = (ms: number) => {
        a.currentTime = ms;
        return el.getBoundingClientRect()[axis];
      };
      const points = [0, 1000 / 60, 2000 / 60].map(sample);
      a.finish();
      el.removeAttribute("data-motion");
      return [...points, el.getBoundingClientRect()[axis]];
    }, axis);
    expect(Math.abs(first - start)).toBeLessThan(1);
    expect(Math.abs(last - start)).toBeGreaterThan(4);
    const step = (point: number) => (point - first) / (last - first);
    expect(step(second)).toBeGreaterThan(0.1);
    expect(step(second)).toBeLessThan(0.5);
    expect(step(third)).toBeGreaterThan(step(second));
    expect(step(third)).toBeLessThan(0.85);
  }
  // Interrupt a vertical step with a shifted word motion. The new motion
  // must start at the painted position, not the previous destination.
  await key(app, "j");
  await expect(block).toHaveAttribute("data-motion", "paused");
  const interrupted = await block.evaluate((el) => {
    el.getAnimations().find((a) => a.playState === "paused")!.currentTime = 1000 / 60;
    el.removeAttribute("data-motion");
    return el.getBoundingClientRect().top;
  });
  await key(app, "Shift+W");
  await expect(block).toHaveAttribute("data-motion", "paused");
  const resumed = await block.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    el.getAnimations()
      .find((a) => a.playState === "paused")!
      .finish();
    el.removeAttribute("data-motion");
    return top;
  });
  expect(Math.abs(resumed - interrupted)).toBeLessThan(1);
  await expect(block).toHaveText("A");
  await app.emulateMedia({ reducedMotion: "reduce" });
  await key(app, "l");
  await expect(block).toHaveText("f");
  await expect(block).not.toHaveAttribute("data-motion", "paused");
});
