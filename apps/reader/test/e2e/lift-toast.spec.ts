import type { Page } from "@playwright/test";
import { expect, test } from "./helpers/fixtures";

// Reader's toast, after Telegram's undo bar, on the Elements specimen that
// shows each kind. Undo and its countdown are in toast-identity.spec.ts.
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

const toast = (page: Page) => page.locator(".lift-toast");
const show = (page: Page, state: string) =>
  page.goto(`/debug/elements/frame/feedback?state=${state}`);

test("an action closes its toast", async ({ page }) => {
  await show(page, "finished");
  await expect(toast(page)).toContainText("Changed Reading to Finished.");
  await toast(page).getByRole("button", { name: "Back to library" }).tap();
  await expect(toast(page)).toHaveCount(0);
});

test("a second line sits under a bold first, beside the action", async ({
  page,
}) => {
  await show(page, "two-lines");
  const bar = toast(page);
  await expect(bar.locator(".lift-toast-title")).toHaveText(
    "Couldn’t open Activity.",
  );
  await expect(bar).toContainText("Reload to try again.");
  // The pill comes to rest 12 px from each side and above the bottom edge.
  await expect
    .poll(async () => (await bar.boundingBox())!.x)
    .toBeCloseTo(12, 0);
  const [box, words, action] = await Promise.all([
    bar.boundingBox(),
    bar.locator(".lift-toast-words").boundingBox(),
    bar.getByRole("button", { name: "Reload" }).boundingBox(),
  ]);
  expect(844 - (box!.y + box!.height)).toBeCloseTo(12, 0);
  // The words start after the 50 px slot of the icon; the action's target
  // runs to the pill's end and over its whole height.
  expect(words!.x - box!.x).toBeCloseTo(50, 0);
  expect(action!.x + action!.width).toBeCloseTo(box!.x + box!.width, 0);
  expect(action!.height).toBeCloseTo(box!.height, 0);
});

test("a tap on the toast sends it away", async ({ page }) => {
  await show(page, "error");
  await expect(toast(page)).toHaveText("Could not copy the text.");
  await toast(page).tap();
  await expect(toast(page)).toHaveCount(0);
});
