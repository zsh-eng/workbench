import { expect } from "@playwright/test";
import { addNote, button, editor, key, run, test } from "./steps";

test("both sidebar shortcuts keep the editor selection and win over a pending Vim leader", async ({
  app,
}) => {
  await addNote(app, "Soundings", "North");
  const tree = app.getByRole("tree");
  const details = app.getByRole("complementary", { name: "Note details" });
  await key(app, "Mod+a");
  await key(app, "Mod+b");
  await expect(tree).toBeHidden();
  await key(app, "Mod+Shift+b");
  await expect(details).toBeVisible();
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("South");
  await expect(editor(app)).toHaveText("South");
  await run(app, "Turn Vim on");
  await key(app, "Space");
  await key(app, "Mod+b");
  await expect(tree).toBeVisible();
  await expect(app.getByRole("dialog")).toHaveCount(0);
  await key(app, "Mod+Shift+b");
  await expect(details).toBeHidden();
  await expect(editor(app)).toBeFocused();
  await expect(editor(app)).toHaveText("South");
});

test("reassigning the secondary sidebar releases its key without reviving bold", async ({
  app,
}) => {
  await addNote(app, "Entries", "High tide");
  await run(app, "Keyboard shortcuts");
  const binding = button(app, "Shortcut for Toggle secondary sidebar");
  await binding.click();
  await key(app, "Mod+Shift+u");
  await expect(button(app, "Reset Toggle secondary sidebar")).toBeVisible();
  await key(app, "Escape");
  await app.reload();
  await editor(app).focus();
  await key(app, "Mod+a");
  await key(app, "Mod+Shift+b");
  await expect(button(app, "Close details")).toBeHidden();
  await expect(editor(app)).toHaveText("High tide");
  await key(app, "Mod+Shift+u");
  await expect(button(app, "Close details")).toBeVisible();
  await expect(button(app, "Note details")).toHaveAttribute("data-keys", /U$/);
});

test("note details stay reachable between the phone and docked sidebar widths", async ({ app }) => {
  const drawer = app.getByRole("dialog", { name: "Note details" });
  await addNote(app, "Soundings", "North");
  // Make the race deterministic. The viewport has changed but the normal
  // resize handler has not run when the first shortcut is dispatched.
  await app.evaluate(() => {
    window.addEventListener(
      "resize",
      (event) => {
        if (window.innerWidth === 840) event.stopImmediatePropagation();
      },
      { capture: true },
    );
  });
  await app.setViewportSize({ width: 840, height: 774 });
  for (const [dismiss, next] of [
    ["Mod+Shift+b", "South"],
    ["Escape", "East"],
    ["resize", "West"],
  ]) {
    await key(app, "Mod+a");
    await key(app, "Mod+Shift+b");
    await expect(drawer).toBeVisible();
    await expect(drawer).toBeFocused();
    if (dismiss === "resize") await app.setViewportSize({ width: 1250, height: 774 });
    else await key(app, dismiss);
    await expect(drawer).toBeHidden();
    await expect(editor(app)).toBeFocused();
    await app.keyboard.insertText(next);
    await expect(editor(app)).toHaveText(next);
  }
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(app.locator("[data-platform]")).toHaveAttribute("data-platform", /ios|android/);
  await key(app, "Mod+b");
  await expect(app.getByRole("dialog", { name: "Files" })).toBeVisible();
  await key(app, "Mod+Shift+b");
  await expect(drawer).toBeVisible();
});

test("Mac menu replay respects the editor's active composition", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel" });
    Object.assign(window, { damaiNative: { platform: "macos", setBindings: async () => {} } });
  });
  await page.goto("/");
  await editor(page).focus();
  const replay = () =>
    page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("damai:shortcut", { detail: "Mod+Shift+b" }));
    });
  await editor(page).dispatchEvent("compositionstart");
  await replay();
  await expect(button(page, "Close details")).toBeHidden();
  await expect(editor(page)).toBeFocused();
  await editor(page).dispatchEvent("compositionend");
  await replay();
  await expect(button(page, "Close details")).toBeVisible();
});
