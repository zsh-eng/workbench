import type { BrowserContext, Page } from "@playwright/test";
import { DATABASE_MODULE } from "../helpers/global-setup";
import signedOut from "./signed-out";

/** One finished book, one in progress and one opened by mistake. */
export async function seedReadingVisits(page: Page) {
  await page.evaluate(async (path) => {
    const { syncV2Db: db } = await import(path);
    const library = "/src/features/design/sample-library.ts";
    const { SAMPLE_LIBRARY } = await import(library);
    const books = SAMPLE_LIBRARY.slice(0, 3).map(
      ({ book }: { book: { id: string } }) => ({
        ...book,
        isDeleted: false,
      }),
    );
    const day = new Date();
    day.setHours(9, 0, 0, 0);
    const at = (daysAgo: number) => day.getTime() - daysAgo * 86_400_000;
    const visit = (index: number, startedAt: number, seconds: number) => {
      const activeMs = seconds * 1000;
      return {
        id: String(startedAt),
        bookId: books[index].id,
        deviceId: "phone",
        readerInstanceId: String(startedAt),
        startedAt,
        activeMs,
        lastActiveAt: startedAt + activeMs,
        endedAt: startedAt + activeMs,
        startSpineIndex: 1,
        endSpineIndex: 1,
        startScrollProgress: 0,
        endScrollProgress: 0,
        isDeleted: false,
      };
    };
    await db.books.bulkPut(books);
    await db.readingSessions.bulkPut([
      visit(0, at(1), 590),
      visit(0, at(1) + 600_000, 10),
      visit(1, at(10), 1800),
      visit(2, at(2), 8),
    ]);
    await db.readingState.bulkPut(
      ["reading", "finished"].map((status, index) => ({
        id: status,
        bookId: books[index].id,
        status,
        timestamp: at(index ? 10 : 1),
        createdAt: at(index ? 10 : 1),
        isDeleted: false,
      })),
    );
  }, DATABASE_MODULE);
}

export default async function readingVisits(kit: {
  page: Page;
  context: BrowserContext;
}) {
  await signedOut(kit);
  await kit.page.goto("/");
  await seedReadingVisits(kit.page);
}
