import type { Page } from "@playwright/test";
import { expect, showNotesCapsule, turnPastCover, waitForReaderReady } from "../helpers/fixtures";

/** Visit the three empty screens with a fresh guest library containing Alice. */
export default async function miniatures({ page }: { page: Page }) {
  const pause = async (subject: string) => {
    await expect(page.locator(`[data-miniature="${subject}"] img[data-ready]`)).toBeVisible();
    await page.waitForTimeout(1740);
  };
  const places = page.getByRole("navigation", { name: "Places" });
  const go = (name: string) => places.getByRole("link", { name }).tap();
  await go("Highlights");
  await pause("highlights");
  await go("Sessions");
  await pause("sessions");
  await go("Library");
  await page
    .getByRole("link", { name: /^Open Alice/ })
    .first()
    .tap();
  await waitForReaderReady(page);
  const prompt = page.getByRole("button", { name: "Mark as reading", exact: true });
  await expect(prompt).toBeVisible();
  await page.waitForTimeout(1400);
  await prompt.tap();
  await page.waitForTimeout(1850);
  await turnPastCover(page);
  await showNotesCapsule(page);
  await page.getByRole("button", { name: "Open notebook", exact: true }).tap();
  await pause("notes");
}
