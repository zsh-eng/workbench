import type { Page } from "@playwright/test";
import bookSpread from "./reader-book-spread";
import { currentPages, expect, waitForReaderReady } from "../helpers/fixtures";

/** Record a slow page turn from the Library, including the release. */
export default async function swipe({ page }: { page: Page }) {
  await page
    .getByRole("link", { name: /^Open Alice/ })
    .first()
    .tap();
  await bookSpread({ page });
  const before = await currentPages(page);
  const cdp = await page.context().newCDPSession(page);
  for (let step = 0; step <= 30; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: step ? "touchMove" : "touchStart",
      touchPoints: [{ x: 340 - 9 * step, y: 670 - 3 * step }],
    });
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(320);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
  await expect.poll(() => currentPages(page)).not.toEqual(before);
  await waitForReaderReady(page);
  await page.waitForTimeout(720);
}
