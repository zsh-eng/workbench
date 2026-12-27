import { test, expect, openAccountMenu } from "./helpers/fixtures";
import { deviceHistory } from "./kit/devices";

test.use({
  signedIn: true,
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  timezoneId: "America/Los_Angeles",
});

test("from Library only this device animates, with independent folds for older devices and browsers", async ({
  page,
}) => {
  await deviceHistory(page);
  await page.goto("/");
  const menu = await openAccountMenu(page);
  await menu.getByRole("menuitem", { name: "Devices", exact: true }).tap();
  await expect(page.getByText("This device", { exact: true })).toBeVisible();
  const current = page.locator("[data-device-model=iphone][data-animate] img");
  await expect(current).toBeVisible();
  await expect(current).toHaveCSS("animation-name", "open-device");
  await expect(current).toHaveCSS("animation-iteration-count", "1");
  await expect(current).toHaveJSProperty("naturalWidth", 192 * 36);
  const others = page.getByRole("region", { name: "Other devices" });
  await expect(others.getByRole("heading", { level: 3 })).toHaveText([
    "Mac",
    "iPad",
    "Android phone",
  ]);
  await expect(others.locator("[data-device-model] img:visible")).toHaveCount(3);
  for (const image of await others.locator("[data-device-model] img").all()) {
    await expect(image).toHaveCSS("animation-name", "none");
    await expect(image).toHaveJSProperty("naturalWidth", 256);
  }
  const older = page.locator("summary").filter({ hasText: "Older devices" });
  const sessions = page.locator("summary").filter({ hasText: "Signed-in browsers" });
  await expect(older).toContainText("4");
  await expect(sessions).toContainText("3");
  await expect(page.getByText("Windows PC")).toHaveCount(0);
  await older.tap();
  await expect(page.getByText("Windows PC")).toBeVisible();
  await expect(others.locator("details img")).toHaveCount(0);
  await expect(page.getByText("This browser")).toHaveCount(0);
  await sessions.tap();
  await expect(page.getByText("This browser")).toBeVisible();
  await expect(page.getByText("Chrome 139")).toBeVisible();
  await older.press("Enter");
  await expect(page.getByText("Windows PC")).toHaveCount(0);
  await expect(page.getByText("This browser")).toBeVisible();
  await sessions.press("Space");
  await expect(page.getByText("This browser")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("crossing 30 days folds a row while open, and refreshed activity restores it", async ({
  page,
}) => {
  const now = Date.UTC(2026, 10, 15, 12);
  await page.clock.install({ time: now - 45000 });
  const rows = await deviceHistory(page, now);
  const tablet = rows.find((d) => d.clientId === "ipad")!;
  tablet.lastActiveAt = new Date(now - 30 * 86400000).toISOString();
  await page.goto("/devices");
  const older = page.locator("summary").filter({ hasText: "Older devices" });
  await expect(older).toContainText("4");
  await page.clock.pauseAt(now);
  // Wake exactly at 30 days. The next transition must happen on the timer alone.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("30 days ago")).toBeVisible();
  await page.clock.runFor(1);
  await expect(older).toContainText("5");
  await expect(page.getByText("iPad", { exact: true })).toHaveCount(0);
  await page.clock.resume();
  tablet.lastActiveAt = new Date(now).toISOString();
  await page.reload();
  await expect(older).toContainText("4");
  await expect(page.locator("#other-devices h3").first()).toHaveText("iPad");
});

test("missing history, reduced motion and unavailable models keep this device usable", async ({
  page,
}) => {
  const rows = await deviceHistory(page);
  rows.length = 0;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/devices");
  await expect(page.getByText("No other devices have connected to Reader.")).toBeVisible();
  await expect(page.getByText("Older devices")).toHaveCount(0);
  const image = page.locator("[data-device-model] img");
  await expect(image).toBeVisible();
  await expect(image).toHaveCSS("animation-name", "none");
  await expect(image).toHaveJSProperty("naturalWidth", 256);
  await page.route(/\/iphone-light-256\.webp/, (route) =>
    route.request().resourceType() === "image" ? route.abort() : route.fallback(),
  );
  await page.reload();
  await expect(image).toHaveJSProperty("complete", true);
  await expect(image).toHaveJSProperty("naturalWidth", 0);
  await expect(page.locator("[data-device-model] svg")).toBeVisible();
  await expect(page.getByText("This device")).toBeVisible();
});

test("offline shows saved devices and checks browser sessions again on reconnect", async ({
  page,
}) => {
  await deviceHistory(page);
  await page.goto("/devices");
  await expect(page.getByText("Android phone")).toBeVisible();
  await page.goto("/");
  const menu = await openAccountMenu(page);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await menu.getByRole("menuitem", { name: "Devices", exact: true }).tap();
  await expect(page.getByText(/Showing saved device activity/)).toBeVisible();
  await expect(page.getByText("Android phone")).toBeVisible();
  await page.getByText("Signed-in browsers").tap();
  await expect(page.getByText(/Couldn’t check signed-in browsers/)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("This browser")).toBeVisible();
  await expect(page.getByText(/Showing saved device activity/)).toHaveCount(0);
});

test.describe("high-density displays", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1280, height: 850 } });
  test("requests only one matching image per device, including after switching to reduced motion", async ({
    page,
  }) => {
    await deviceHistory(page);
    const requests: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (request.resourceType() === "image" && path.includes("/reader/devices/"))
        requests.push(path.split("/").at(-1)!);
    });
    await page.goto("/devices");
    const current = page.locator("[data-device-model=iphone] img");
    await expect(page.locator("[data-device-model] img:visible")).toHaveCount(4);
    await expect(current).toHaveJSProperty("naturalWidth", 224 * 36);
    expect([...requests].sort()).toEqual([
      "ipad-light-256.webp",
      "iphone-light-224.webp",
      "macbook-light-256.webp",
      "phone-light-256.webp",
    ]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(current).toHaveJSProperty("naturalWidth", 256);
    await expect(current).toHaveCSS("animation-name", "none");
    expect(requests.slice(4)).toEqual(["iphone-light-256.webp"]);
  });
});

test("an unavailable animation falls back to a complete still", async ({ page }) => {
  await deviceHistory(page);
  await page.route(/\/iphone-light-192\.webp/, (route) =>
    route.request().resourceType() === "image" ? route.abort() : route.fallback(),
  );
  await page.goto("/devices");
  const current = page.locator("[data-device-model=iphone] img");
  await expect(current).toBeVisible();
  await expect(current).toHaveJSProperty("naturalWidth", 256);
  await expect(current).toHaveCSS("animation-name", "none");
});
