import type { BrowserContext, Page } from "@playwright/test";
import { seedReadingHistory } from "../helpers/reading-history";
import sampleBook from "./sample-book";

/**
 * agent-kit `--before`: the sample book with a few days of reading stored,
 * for Reader tools → History. Returns `{book}` for `/reader/{book}`.
 */
export default async function readingHistory(kit: {
  page: Page;
  context: BrowserContext;
}) {
  const { book } = await sampleBook(kit);
  await seedReadingHistory(kit.page, book);
  return { book };
}
