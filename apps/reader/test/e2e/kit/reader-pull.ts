import type { Page } from "@playwright/test";
import bookSpread from "./reader-book-spread";
export default async function pull({ page }: { page: Page }) {
  if (new URL(page.url()).pathname === "/")
    await page
      .getByRole("link", { name: /^Open Alice/i })
      .first()
      .tap();
  await bookSpread({ page });
  const cdp = await page.context().newCDPSession(page);
  for (let step = 0; step <= 36; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: step ? "touchMove" : "touchStart",
      touchPoints: [{ x: 195, y: 780 - step * 13 }],
    });
    await page.waitForTimeout(17);
  }
  await page.waitForTimeout(400);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.waitForTimeout(1150);
  const back = page.getByRole("button", { name: "Switch back" });
  if (await back.isVisible()) await back.tap();
  await page.waitForTimeout(1000);
}
