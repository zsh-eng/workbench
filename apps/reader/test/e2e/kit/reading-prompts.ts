import type { Page } from "@playwright/test";
import { expect, openAccountMenu } from "../helpers/fixtures";

/** Compare the same decision in every layout, starting in the Library. */
export default async function readingPrompts({ page }: { page: Page }) {
  const menu = await openAccountMenu(page);
  await menu.getByRole("menuitem", { name: "Settings", exact: true }).tap();
  const debug = page.getByRole("switch", { name: "Debug mode" });
  if (!(await debug.isChecked())) await debug.tap();
  await page.getByRole("link", { name: /^Debug tools/ }).tap();
  await page.getByRole("link", { name: /^Reading prompts/ }).tap();
  const card = page.locator("[data-reader-status-prompt]");
  const tap = (name: string) => page.getByRole("button", { name, exact: true }).tap();
  await expect(card).toHaveCount(4);
  await page.waitForTimeout(1650);
  for (const layout of ["Current", "Book", "Status", "Question"]) {
    await tap(layout);
    await page.waitForTimeout(1300);
    await card.getByRole("button", { name: /Mark as reading/ }).tap();
    await expect(card.getByRole("status")).toHaveText("Reading");
    await page.waitForTimeout(900);
  }
  await tap("Last page");
  await page.waitForTimeout(1250);
  await tap("Mark as finished");
  await page.waitForTimeout(760);
  await tap("4 stars");
  await expect(card.getByRole("button", { name: "4 stars" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.waitForTimeout(1000);
}
