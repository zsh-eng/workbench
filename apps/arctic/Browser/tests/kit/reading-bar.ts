import { expect, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

// Record the private, offline preview. Pause between gestures to show each state.
export default async function ({ page }: { page: Page }) {
  await page.goto(pathToFileURL(resolve("arctic-study.local/index.html")).href);
  const bar = page.locator(".study-bar");
  await page.locator(".prose").waitFor();
  await page.evaluate(() => document.fonts.ready);
  const width = page.viewportSize()!.width;
  const reduced = await page.evaluate(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  if (reduced) await expect(bar).toHaveCSS("transition-property", "none");
  const move = async (delta: number, shown: boolean) => {
    await page.evaluate((top) => scrollBy({ top, behavior: "smooth" }), delta);
    await page.waitForTimeout(850);
    await expect(bar).toHaveCSS("opacity", shown ? "1" : "0");
    await page.screenshot({
      path: resolve(
        "arctic-study.local/" + (shown ? "up-" : "down-") + width + ".png",
      ),
    });
  };
  await page.waitForTimeout(600);
  await move(470, false);
  if (reduced) await expect(bar).toHaveCSS("translate", "0px");
  await move(-80, true);
  await page.waitForTimeout(400);
}
