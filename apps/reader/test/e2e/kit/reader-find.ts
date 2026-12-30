import type { Page } from "@playwright/test";
import { nextSpread, waitForReaderReady, expect } from "../helpers/fixtures";

export default async function readerFind({ page }: { page: Page }) {
  const phone = page.viewportSize()!.width < 700;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  if (await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)) {
    await page.evaluate(() => {
      localStorage.setItem("epub-reader-settings", JSON.stringify({ theme: "night" }));
    });
    await page.reload();
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  }
  await waitForReaderReady(page);
  for (let i = 0; i < (phone ? 10 : 5); i++) await nextSpread(page);
  if (phone) await page.touchscreen.tap(195, 365);
  else await page.mouse.move(200, 10);
  await button("Find in book").click();
  const field = page.getByRole("searchbox", { name: "Search this book" });
  await field.fill("Alice");
  await expect(page.locator("[data-search-status]")).toHaveAttribute("data-search-status", "done");
  await button("Avoid spoilers").click();
  await button("This chapter").click();
  await button("Match case").click();
  await expect(page.locator("[data-search-status]")).toHaveAttribute("data-search-status", "done");
  await page.waitForTimeout(480);
}
