import { expect } from "@playwright/test";
import { button, editor, focus, test } from "./steps";

const ios =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1";
const android =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/137.0 Mobile Safari/537.36";

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 393, height: 852 },
  userAgent: async ({ browserName }, use) => use(browserName === "webkit" ? ios : android),
});

test("Back and Forward stay put as a second document opens and history changes", async ({
  app,
}) => {
  const back = button(app, "Back"),
    forward = button(app, "Forward");
  await expect(back).toBeDisabled();
  await expect(forward).toBeDisabled();
  const x = async () => Promise.all([back, forward].map(async (el) => (await el.boundingBox())!.x));
  const before = await x();
  await button(app, "Show files").tap();
  await app.getByRole("treeitem", { name: "Field recordings", exact: true }).tap();
  await expect(focus(app)).toHaveAttribute("aria-label", /Field recordings\.md$/);
  await expect(back).toBeEnabled();
  await expect(forward).toBeDisabled();
  expect(await x()).toEqual(before);
  await back.tap();
  await expect(editor(app)).toContainText("The shape of silence");
  await expect(back).toBeDisabled();
  await expect(forward).toBeEnabled();
  expect(await x()).toEqual(before);
  await forward.tap();
  await expect(editor(app)).toContainText("Tidal pool");
  await expect(forward).toBeDisabled();
  expect(await x()).toEqual(before);
  await app.setViewportSize({ width: 320, height: 568 });
  const footer = app.getByRole("navigation", { name: "Mobile navigation" });
  expect(await footer.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
});
