import { expect } from "@playwright/test";
import { button, open, test } from "./steps";
test("history controls keep their geometry across navigation, including a hidden sidebar", async ({
  app,
}) => {
  const back = button(app, "Back"),
    forward = button(app, "Forward");
  await expect(back).toBeDisabled();
  await expect(forward).toBeDisabled();
  const position = async () => Promise.all([back.boundingBox(), forward.boundingBox()]);
  const initial = await position();
  await open(app, "Field recordings");
  await expect(back).toBeEnabled();
  expect(await position()).toEqual(initial);
  await button(app, "Hide sidebar").click();
  await expect(button(app, "Show sidebar")).toBeVisible();
  await back.click();
  await expect(forward).toBeEnabled();
  const hidden = await position();
  await forward.click();
  await expect(back).toBeEnabled();
  expect(await position()).toEqual(hidden);
  const show = await button(app, "Show sidebar").boundingBox();
  expect(show!.x + show!.width).toBeLessThanOrEqual(hidden[0]!.x);
});
test("toolbar hints leave the hit area and active shortcut intact", async ({ app }) => {
  const target = button(app, "Quick open");
  const hint = app.getByRole("tooltip");
  const before = await target.boundingBox();
  await target.hover();
  await expect(hint).toContainText("Quick open");
  await expect(hint.locator("kbd")).toContainText(/o/i);
  expect(await target.boundingBox()).toEqual(before);
  await button(app, "Hide sidebar").hover();
  await expect(hint).toContainText("Hide sidebar");
  await app.keyboard.press("Escape");
  await expect(hint).toHaveCount(0);
  await target.click();
  await expect(app.getByRole("combobox")).toBeFocused();
  await expect(hint).toHaveCount(0);
});
