import type { Page } from "@playwright/test";
import { expect, nextSpread, waitForReaderReady } from "../helpers/fixtures";
import bookSpread from "./reader-book-spread";

async function openSample(page: Page) {
  await page
    .getByRole("link", { name: /^Open Alice/i })
    .first()
    .tap();
  await waitForReaderReady(page);
}

export function selectLastLine(page: Page, through?: string) {
  return selectEdge(page, "end", through);
}

export async function selectEdge(
  page: Page,
  edge: "start" | "end",
  through?: string,
) {
  const text = await page
    .locator(
      '[data-reader-spread-layer="current"] p[data-reader-block-id] > span',
    )
    .nth(edge === "start" ? 0 : -1)
    .evaluate((line, through) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      if (through) {
        const node = document
          .createTreeWalker(line, NodeFilter.SHOW_TEXT)
          .nextNode();
        if (!node?.textContent?.startsWith(through))
          throw new Error(
            `Expected the last line to start with ${through}, got ${line.textContent}`,
          );
        range.setEnd(node, through.length);
      }
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    }, through);
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString()))
    .toBe(text);
  await page.evaluate(() =>
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })),
  );
  await expect(page.locator(`[data-selection-edge=${edge}]`)).toBeVisible();
  return text;
}

/** Some native selections survive a tap when the browser skips its click. */
export async function tapWithoutClick(page: Page, x: number, y: number) {
  await page.evaluate(() =>
    document.addEventListener("touchend", (event) => event.preventDefault(), {
      capture: true,
      passive: false,
      once: true,
    }),
  );
  await page.touchscreen.tap(x, y);
}

/** Kit clip with sample-book.ts and optional KIT_ACTION=previous|partial|dismiss. */
export default async function compare({ page }: { page: Page }) {
  await openSample(page);
  await bookSpread({ page });
  const previous = process.env.KIT_ACTION === "previous";
  if (previous) {
    await nextSpread(page);
    await waitForReaderReady(page);
    await page.waitForTimeout(450);
    // Peek at the page count before selecting the first line.
    const cdp = await page.context().newCDPSession(page);
    for (let i = 0; i <= 12; i++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [{ x: 195, y: 650 - i * 15 }],
      });
      await page.waitForTimeout(20);
    }
    await page.waitForTimeout(550);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await page.waitForTimeout(900);
    await selectEdge(page, "start");
  } else {
    await selectLastLine(
      page,
      process.env.KIT_ACTION === "partial" ? "“Oh dear!" : undefined,
    );
  }
  const tab = page.getByRole("button", { name: /^Extend selection/ });
  await expect(tab).toBeVisible();
  await page.waitForTimeout(1150);
  if (process.env.KIT_ACTION === "dismiss") {
    await page.evaluate(() => {
      document.addEventListener("pointerdown", ({ clientX, clientY }) => {
        const ring = document.createElement("div");
        ring.style.cssText = `position:fixed;pointer-events:none;z-index:9999;left:${clientX - 19}px;top:${clientY - 19}px;width:38px;height:38px;border-radius:50%;background:#3896ee44;border:2px solid #3896ee`;
        document.body.append(ring);
        ring.animate(
          [
            { transform: "scale(.55)" },
            { transform: "scale(1.25)", opacity: 0 },
          ],
          500,
        ).onfinish = () => ring.remove();
      });
    });
    await tapWithoutClick(page, 310, 410);
    await page.waitForTimeout(900);
    await tapWithoutClick(page, 310, 410);
    await page.waitForTimeout(1200);
    return;
  }
  await tab.tap();
  await expect(
    page.locator('[data-reader-scroll-stage="settled"]'),
  ).toBeVisible();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Highlight with yellow" }).tap();
  await page.waitForTimeout(1300);
}
