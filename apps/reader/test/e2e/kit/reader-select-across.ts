import type { Page } from "@playwright/test";
import {
  expect,
  openAccountMenu,
  waitForReaderReady,
} from "../helpers/fixtures";
import bookSpread from "./reader-book-spread";

export async function chooseCue(page: Page, variant: string) {
  const menu = await openAccountMenu(page);
  await menu.getByRole("menuitem", { name: "Settings" }).tap();
  const toggle = page.getByRole("switch", { name: "Debug mode" });
  if (!(await toggle.isChecked())) await toggle.tap();
  await page.getByRole("link", { name: /Debug tools/ }).tap();
  const radio = page.getByRole("radio", { name: variant, exact: true });
  await page.getByText(variant, { exact: true }).tap();
  await expect(radio).toBeChecked();
  const back = page.getByRole("link", { name: "Back to library" });
  await expect(back).toHaveCount(1);
  await back.tap();
  await openSample(page);
}

async function openSample(page: Page) {
  await page
    .getByRole("link", { name: /^Open Alice/i })
    .first()
    .tap();
  await waitForReaderReady(page);
}

/** A real browser selection, starting on the last line of page seven. */
export async function selectLastLine(page: Page, through?: string) {
  const text = await page
    .locator(
      '[data-reader-spread-layer="current"] p[data-reader-block-id] > span',
    )
    .last()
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
  await expect(page.locator("[data-reader-spill-tab=end]")).toBeVisible();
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

/** Kit clip with sample-book.ts, KIT_CUE=current|extend|follow and optional KIT_ACTION=partial|dismiss. */
export default async function compare({ page }: { page: Page }) {
  const mode = process.env.KIT_CUE;
  if (!mode) await openSample(page);
  else
    await chooseCue(
      page,
      mode === "follow"
        ? "Follow the handle"
        : mode === "extend"
          ? "Extend selection"
          : "Small tab",
    );
  await bookSpread({ page });
  // At 390 × 700, the bottom line contains more than one sentence.
  const partial = process.env.KIT_ACTION === "partial";
  await selectLastLine(page, partial ? "“Oh dear!" : undefined);
  const tab = page.locator("[data-reader-spill-tab=end]");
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
  if (mode === "follow") {
    const rect = (await tab.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const x = rect.x + rect.width * 0.88,
      y = rect.y + 20;
    for (let i = 0; i <= 32; i++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [{ x: x - 4 * i, y: y + Math.min(i * 2, 36) }],
      });
      await page.waitForTimeout(17);
    }
    await page.waitForTimeout(640);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } else await tab.tap();
  await expect(
    page.locator('[data-reader-scroll-stage="settled"]'),
  ).toBeVisible();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Highlight with yellow" }).tap();
  await page.waitForTimeout(1300);
}
