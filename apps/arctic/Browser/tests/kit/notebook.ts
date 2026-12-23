import { expect, type Page } from "@playwright/test";

export default async function ({ page }: { page: Page }) {
  const pause = (ms: number) => page.waitForTimeout(ms);
  const tap = async (name: string | RegExp, ms = 650) => {
    await page.getByRole("button", { name, exact: true }).first().tap();
    await pause(ms);
  };
  await tap("Settings", 480);
  await tap(/^Colours/);
  for (const name of ["Pine", "Night", "Flexoki"]) {
    await page.getByRole("radio", { name, exact: true }).tap();
    await pause(660);
  }
  await tap("Done", 380);
  await tap("Back to library", 420);
  await tap("View, Saved", 500);
  await tap("Highlights", 850);
  await expect(page.locator(".shelf-quote")).toHaveCount(3);
  await tap("Hide passages");
  await tap("Show passages");
  await tap("Share passage", 940);
  await tap("Sentence", 900);
  await tap("Paragraph", 1400);
  await tap("Quote", 720);
  await tap("Close", 520);
  await page.locator(".shelf-quote").first().tap();
  await expect(
    page.locator('.arctic-ink[style*="--hl-ink-sage"]').first(),
  ).toBeInViewport();
  await pause(1300);
}
