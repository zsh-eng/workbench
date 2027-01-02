import { expect } from "@playwright/test";
import { test, key } from "./steps";

test("settings pages share one modal, backdrop and keyboard focus", async ({ app }) => {
  await key(app, "Mod+,");
  const panel = app.getByRole("dialog", { name: "Settings" });
  const nav = panel.getByRole("navigation", { name: "Preferences" });
  await expect(nav).toBeVisible();
  const root = await panel.elementHandle();
  const rail = await nav.elementHandle();
  await panel.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
    new MutationObserver((records) => {
      if (records.length) el.dataset.toggled = "true";
    }).observe(el, { attributes: true, attributeFilter: ["open"] });
  });
  const frame = await panel.boundingBox();
  for (const name of ["Shortcuts", "Plugins", "Vaults", "Sync and agents", "Editor"]) {
    const button = nav.getByRole("button", { name, exact: true });
    await button.focus();
    await key(app, "Enter");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    expect(await panel.evaluate((el, original) => el === original, root)).toBe(true);
    expect(await nav.evaluate((el, original) => el === original, rail)).toBe(true);
    expect(await panel.getAttribute("data-toggled")).toBeNull();
    await expect(button).toBeFocused();
    expect(await panel.boundingBox()).toEqual(frame);
  }
  await key(app, "Escape");
  await expect(panel).toHaveCount(0);
});
