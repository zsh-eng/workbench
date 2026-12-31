import { expect } from "@playwright/test";
import { field, key, test } from "./steps";

test("desktop commands open without motion and keep ten complete options in view", async ({
  app,
}) => {
  await app.emulateMedia({ reducedMotion: "no-preference" });
  await key(app, "Mod+k");
  const palette = app.getByRole("dialog", { name: "Quick actions" });
  await expect(field(app)).toBeFocused();
  const motion = await palette.evaluate((node) => [
    getComputedStyle(node).animationName,
    getComputedStyle(node, "::backdrop").animationName,
  ]);
  expect(motion).toEqual(["none", "none"]);
  const options = palette.getByRole("option");
  await expect(options.nth(9)).toBeInViewport({ ratio: 1 });
  await key(app, "ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await expect(options.last()).toBeInViewport({ ratio: 1 });
  await key(app, "ArrowDown");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await expect(options.first()).toBeInViewport({ ratio: 1 });
  await expect(field(app)).toBeFocused();
});
