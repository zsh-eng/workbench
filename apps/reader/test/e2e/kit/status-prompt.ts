import type { Page } from "@playwright/test";
import { expect, importSampleBook, nextSpread, waitForReaderReady } from "../helpers/fixtures";

/** Record opening a book and confirming its reading status. */
export default async function statusPrompt({ page }: { page: Page }) {
  // Also works against a production build in a fresh guest context,
  // where the dev server's database module is unavailable.
  if (process.env.KIT_IMPORT === "epub") await importSampleBook(page);
  await page
    .getByRole("link", { name: /^Open Alice/i })
    .first()
    .tap();
  if (process.env.KIT_ACTION === "automatic") {
    await waitForReaderReady(page);
    // Leave the title and contents behind. Keep the real animation clock.
    for (let i = 0; i < 9; i++) await nextSpread(page);
    for (let i = 0; i < 2; i++) {
      await page.waitForTimeout(30_500);
      await nextSpread(page);
    }
    const card = page.locator("[data-reader-status-prompt][data-automatic]");
    await expect(card.getByRole("status")).toHaveText("Reading");
    await page.waitForTimeout(2400);
    await card.getByRole("button", { name: "Undo" }).tap();
    await expect(card.getByRole("status")).toHaveText("Status cleared");
    await expect(card).toHaveCount(0);
    await page.waitForTimeout(750);
    return;
  }
  const finish = process.env.KIT_ACTION === "finish";
  if (finish) {
    await page.getByRole("button", { name: "Dismiss reading status prompt" }).tap();
    await waitForReaderReady(page);
  }
  const prompt = page.getByRole("button", {
    name: finish ? "Mark as finished" : "Mark as reading",
    exact: true,
  });
  if (finish) {
    for (let i = 0; i < 250 && !(await prompt.isVisible()); i++) await nextSpread(page);
  }
  await expect(prompt).toBeVisible();
  await page.waitForTimeout(1580);
  await prompt.tap();
  if (finish) {
    await page.waitForTimeout(920);
    await page.getByRole("button", { name: "4 stars" }).tap();
  } else
    await expect(page.locator("[data-reader-status-prompt]").getByRole("status")).toHaveText(
      "Reading",
    );
  await page.waitForTimeout(2030);
}
