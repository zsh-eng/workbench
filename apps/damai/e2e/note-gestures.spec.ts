import { expect, type Page } from "@playwright/test";
import { button, editor, focus, field, test } from "./steps";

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

async function touch(app: Page) {
  const client = await app.context().newCDPSession(app);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", x = 0, y = 0) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchStart" || type === "touchMove" ? [{ id: 0, x, y }] : [],
    });
  const move = async (x: number, y: number, dx: number, dy: number, steps = 10) => {
    await finger("touchStart", x, y);
    for (let i = 1; i <= steps; i++)
      await finger("touchMove", x + (dx * i) / steps, y + (dy * i) / steps);
  };
  const release = () => finger("touchEnd");
  const pause = async () => app.waitForTimeout(138);
  const stop = () => finger("touchCancel");
  return { finger, move, release, pause, stop, detach: () => client.detach() };
}

test("a drawer stays dismissed after crossing the desktop breakpoint and rotating back", async ({
  app,
}) => {
  const panel = app.locator('div[role="dialog"]');
  await button(app, "Show files").tap();
  await expect(panel.getByRole("tree")).toBeVisible();
  await app.setViewportSize({ width: 1360, height: 820 });
  await expect(app.locator("[data-platform=desktop]")).toBeVisible();
  await app.setViewportSize({ width: 393, height: 852 });
  await expect(button(app, "Show files")).toBeVisible();
  // The hidden, inert surface still paints. Check the DOM, including hidden roles.
  await expect(panel).toHaveCount(0);
  await expect(app.locator('[aria-label="Close drawer"]')).toHaveCount(0);
  await button(app, "Note details").tap();
  await expect(app.getByRole("dialog", { name: "Note details" })).toBeVisible();
});

for (const direction of ["opening", "closing"] as const) {
  test(`Back cancels the drawer’s ${direction} swipe before touchend`, async ({
    app,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Real multi-point touch input requires CDP");
    const { finger, move, release, detach } = await touch(app);
    const drawer = app.getByRole("dialog", { name: "Files", exact: true });
    if (direction === "opening") {
      await move(55, 146, 142, 4);
    } else {
      await button(app, "Show files").tap();
      await expect(drawer).toBeVisible();
      await expect.poll(() => drawer.evaluate((n) => n.getAnimations().length)).toBe(0);
      await move(242, 176, -48, 2);
    }
    await expect(drawer).toBeVisible();
    expect((await drawer.boundingBox())!.x).toBeLessThan(-20);
    await app.evaluate(() => window.dispatchEvent(new Event("damai:back", { cancelable: true })));
    await expect(drawer).toHaveCount(0);
    await finger("touchMove", 226, 150);
    await release();
    await expect(app.locator('div[role="dialog"]')).toHaveCount(0);
    await expect(app.locator('[aria-label="Close drawer"]')).toHaveCount(0);
    await detach();
  });
}

test("a swipe follows the finger, allows reversal and only arms Quick open at the top", async ({
  app,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Real multi-point touch input requires CDP");
  const { finger, move, release, pause, stop, detach } = await touch(app);
  const drawer = app.getByRole("dialog", { name: "Files", exact: true });
  const details = app.getByRole("dialog", { name: "Note details", exact: true });
  const page = focus(app).locator(".cm-scroller");
  const cue = app.locator("[data-search-pull]");
  await move(55, 146, 142, 4);
  const mid = await drawer.boundingBox();
  expect(mid!.x).toBeLessThan(-40);
  expect(mid!.x + mid!.width).toBeCloseTo(142, -1);
  await finger("touchMove", 78, 146);
  await pause();
  await release();
  await expect(drawer).toHaveCount(0);
  await expect(app.locator('[aria-label="Files"][role="dialog"]')).toHaveCount(0);
  await move(55, 146, 203, 4);
  await release();
  await expect(app.getByRole("tree")).toBeVisible();
  await button(app, "Hide sidebar").tap();
  await expect(app.locator("div[role=dialog]")).toHaveCount(0);
  await move(303, 143, -211, 4);
  await release();
  await expect(details).toBeVisible();
  await button(app, "Close drawer").tap({ position: { x: 10, y: 170 } });
  await expect(app.locator("div[role=dialog]")).toHaveCount(0);
  await move(152, 155, 2, 112);
  await expect(cue).toHaveAttribute("data-armed", "");
  await expect(field(app)).toHaveCount(0);
  await finger("touchMove", 156, 188);
  await expect(cue).not.toHaveAttribute("data-armed");
  await release();
  await expect(field(app)).toHaveCount(0);
  await move(152, 155, 2, 114);
  await expect(cue).toHaveAttribute("data-armed", "");
  await release();
  await expect(field(app)).toBeFocused();
  await button(app, "Dismiss").tap();
  await expect(app.locator("dialog")).toHaveCount(0);
  await move(88, 166, 218, 0);
  await stop();
  await expect(app.locator("div[role=dialog]")).toHaveCount(0);
  await move(182, 460, 2, -210);
  await release();
  await expect.poll(() => page.evaluate((n) => n.scrollTop)).toBeGreaterThan(20);
  await move(147, 177, -2, 99);
  await release();
  await expect(field(app)).toHaveCount(0);
  await expect(editor(app)).not.toBeFocused();
  await detach();
});
