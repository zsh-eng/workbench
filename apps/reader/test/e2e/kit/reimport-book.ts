import { touchAndHold } from "../helpers/library-books";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import {
  chooseFirstBook,
  expect,
  SAMPLE_EPUB_PATH,
  waitForArrival,
  waitForReaderReady,
} from "../helpers/fixtures";

// Run against a fresh signed-out profile. Use the same bytes both times.
export default async function reimportBook({ page }: { page: Page }) {
  const buffer = await readFile(process.env.READER_IMPORT_EPUB ?? SAMPLE_EPUB_PATH);
  const add = async () => {
    const [picker] = await Promise.all([
      page.waitForEvent("filechooser"),
      chooseFirstBook(page).tap(),
    ]);
    await picker.setFiles({ name: "Book.epub", mimeType: "application/epub+zip", buffer });
  };
  await add();
  await waitForArrival(page);
  await page.touchscreen.tap(195, 105);
  await expect(page.locator("[data-arrival-sheet]")).toHaveCount(0);
  const cover = page.locator("[data-lift-preview]").first();
  await touchAndHold(page, cover);
  await page.getByRole("menuitem", { name: "Remove book…" }).tap();
  await page
    .getByRole("dialog", { name: "Remove book?" })
    .getByRole("button", { name: "Remove book", exact: true })
    .tap();
  await expect(chooseFirstBook(page)).toBeVisible();
  await add();
  const sheet = await waitForArrival(page);
  await expect(page.locator("[data-lift-preview]")).toHaveCount(0);
  await expect(page.getByText("Removed book from library.")).toHaveCount(0);
  await page.waitForTimeout(600);
  await sheet.locator("button:has(canvas)").tap();
  await waitForReaderReady(page);
  await page.waitForTimeout(900);
}
