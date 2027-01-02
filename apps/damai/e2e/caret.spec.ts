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
