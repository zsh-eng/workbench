import type { Page } from "@playwright/test";
import { waitForReaderReady } from "../helpers/fixtures";
import { title } from "./chapter-gallery";

export async function drag(page: Page, dx: number, dy: number, steps = 18) {
  const start = 195 - dx / 2;
  if (page.context().browser()?.browserType().name() === "webkit") {
    // WebKit in Playwright exposes single taps and mouse drags, no CDP.
    await page.mouse.move(start, 410);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(start + (dx * i) / steps, 410 + (dy * i) / steps);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
    return;
  }
  const session = await page.context().newCDPSession(page);
  for (let i = 0; i <= steps; i++) {
    await session.send("Input.dispatchTouchEvent", {
      type: i === 0 ? "touchStart" : "touchMove",
      touchPoints: [{ x: start + (dx * i) / steps, y: 410 + (dy * i) / steps }],
    });
    await page.waitForTimeout(16);
  }
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await session.detach();
}

export default async function preview({ page }: { page: Page }) {
  await page
    .getByRole("link", { name: new RegExp("^Open " + title, "i") })
    .first()
    .tap();
  await waitForReaderReady(page);
  const figure = page
    .locator('[data-reader-spread-layer="current"] [data-reader-image-ready]')
    .first();
  await figure.waitFor({ timeout: 6000 });
  await page.waitForTimeout(450);
  const mark = (label: string) =>
    page.evaluate((name) => {
      performance.mark("kit:" + name);
    }, label);
  await mark("open:start");
  await figure.tap();
  await page.waitForTimeout(640);
  await mark("open:end");
  await mark("carousel:start");
  for (const dx of [-260, 260]) {
    await drag(page, dx, 6);
    await page.waitForTimeout(500);
  }
  await mark("carousel:end");
  await mark("dismiss:start");
  await drag(page, 38, 195);
  await page
    .locator("dialog.wb-lightbox")
    .waitFor({ state: "detached", timeout: 2000 });
  await mark("dismiss:end");
  await page.waitForTimeout(780);
}
