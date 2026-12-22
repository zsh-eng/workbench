import type { Page } from "@playwright/test";
import { waitForReaderReady } from "../helpers/fixtures";
export default async function preview({ page }: { page: Page }) {
  if (new URL(page.url()).pathname === "/")
    await page
      .getByRole("link", { name: /^Open A replicated write/i })
      .first()
      .tap();
  await waitForReaderReady(page);
  const figure = page
    .locator('[data-reader-spread-layer="current"] [data-reader-image-ready]')
    .first();
  await figure.waitFor({ timeout: 7000 });
  await page.waitForTimeout(600);
  await figure.tap();
  await page.waitForTimeout(850);
  const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
  if (await zoom.isVisible()) {
    await zoom.tap();
    await page.waitForTimeout(380);
    await zoom.tap();
    await page.waitForTimeout(560);
    const cdp = await page.context().newCDPSession(page);
    for (const x of [318, 285, 252, 220, 185, 150, 115, 80, 45]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: x === 318 ? "touchStart" : "touchMove",
        touchPoints: [{ x, y: 410 }],
      });
      await page.waitForTimeout(28);
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Close", exact: true }).tap();
  }
  await page.waitForTimeout(960);
}
