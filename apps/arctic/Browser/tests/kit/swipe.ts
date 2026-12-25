import { expect, type Page } from "@playwright/test";

// Record with kit clip against the private, disconnected shelf.
export default async function ({ page }: { page: Page }) {
  const client = await page.context().newCDPSession(page);
  const row = page
    .locator('.swipe-track:has(.shelf-row [aria-pressed="false"])')
    .first();
  await row.evaluate((n) => n.scrollIntoView({ block: "center" }));
  const box = (await row.boundingBox())!;
  const y = box.y + box.height / 2;
  const pause = (ms: number) => page.waitForTimeout(ms);
  async function drag(from: number, to: number) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: from, y }],
    });
    for (let i = 1; i <= 16; i++) {
      const x = from + (to - from) * Math.sin(((Math.PI / 2) * i) / 16);
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y }],
      });
    }
    await pause(180);
    await client.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  await pause(400);
  await drag(95, 179);
  await pause(520);
  await page.locator(".swipe-action.queue:not([inert])").tap();
  await expect(page.locator(".shelf-feedback")).toContainText("Added to queue");
  await pause(780);
  await drag(281, 64);
  await expect(page.locator(".shelf-feedback")).toContainText("Archived");
  await pause(860);
  await page.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect(page.locator(".shelf-feedback")).toHaveCount(0);
  await pause(1350);
}
