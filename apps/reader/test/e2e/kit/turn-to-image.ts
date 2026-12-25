import type { Page } from "@playwright/test";
import { nextSpread, waitForReaderReady } from "../helpers/fixtures";

export async function turnToCover(page: Page) {
  const cover = page
    .locator('[data-reader-spread-layer="current"] [data-reader-image-ready]')
    .first();
  await cover.waitFor({ state: "visible", timeout: 6000 });
  const box = (await cover.boundingBox())!;
  const x = Math.round(box.x + box.width * 0.15);
  const y = Math.round(box.y + box.height / 2);
  await nextSpread(page);
  await page.waitForTimeout(500);
  // Replay the mobile event order. Playwright can send the click to the
  // departing page even when a phone hit-tests the incoming spread.
  await page.evaluate(
    async ({ x, y }) => {
      const target = document.elementFromPoint(x, y)!;
      const point = { bubbles: true, cancelable: true, clientX: x, clientY: y };
      for (const type of ["pointerdown", "pointerup"]) {
        target.dispatchEvent(
          new PointerEvent(type, { ...point, pointerId: 7, pointerType: "touch", isPrimary: true }),
        );
      }
      const start = performance.now();
      while (performance.now() - start < 380) {
        await new Promise(requestAnimationFrame);
        const image = document.elementFromPoint(x, y);
        if (
          image instanceof HTMLImageElement &&
          image.hasAttribute("data-lightbox") &&
          image.naturalWidth
        ) {
          image.dispatchEvent(new MouseEvent("click", { ...point, detail: 1 }));
          await new Promise(requestAnimationFrame);
          return;
        }
      }
      throw new Error("No image under the tap after the turn");
    },
    { x, y },
  );
  return { x, y };
}

export default async function preview({ page }: { page: Page }) {
  await page
    .getByRole("link", { name: /^Open Alice/ })
    .first()
    .tap({ timeout: 5000 });
  await waitForReaderReady(page);
  await page.waitForTimeout(350);
  const { x, y } = await turnToCover(page);
  const dialog = page.getByRole("dialog", { name: "Chapter image" });
  await page.waitForTimeout(850);
  console.log({ x, y, opened: await dialog.isVisible() });
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(900);
}
