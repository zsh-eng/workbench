import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, SAMPLE_EPUB_PATH, SAMPLE_BOOK_TITLE, waitForArrival } from "../helpers/fixtures";

/** Import from Home or a populated Library and dismiss the phone sheet by touch. */
export default async function bookArrival({ page }: { page: Page }) {
  const add = page
    .getByRole("button", { name: /^(Open a book|Choose EPUB files|Add books)$/ })
    .first();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), add.tap()]);
  const epub = process.env.READER_IMPORT_EPUB;
  await chooser.setFiles(
    epub
      ? { name: "Book.epub", mimeType: "application/epub+zip", buffer: await readFile(epub) }
      : SAMPLE_EPUB_PATH,
  );
  const sheet = await waitForArrival(page);
  const title = await sheet.getByRole("heading", { level: 2 }).last().innerText();
  await page.waitForTimeout(2250);
  await page.touchscreen.tap(195, 110);
  await expect(page.locator("[data-arrival-sheet]")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: epub ? title : SAMPLE_BOOK_TITLE, level: 3 }),
  ).toBeVisible();
  await page.waitForTimeout(1100);
}
