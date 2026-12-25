import type { Page, BrowserContext } from "@playwright/test";
import { DATABASE_MODULE } from "../helpers/global-setup";
import signedOut from "./signed-out";

/** The public sample books, including their covers, passages and notes. */
export async function seedHighlightBooks(page: Page) {
  await page.evaluate(async (path) => {
    const { syncV2Db: db } = await import(path);
    const seed = "/src/features/design/screens/frame/seed.ts";
    const { sampleRows } = await import(seed);
    const { rows } = await sampleRows({
      deviceId: "phone",
      screen: "highlights",
      state: "default",
    });
    // The standalone Design frames keep covers separately. Import EPUBs
    // with those covers embedded so Reader can also rebuild them offline.
    const arrivals = "/src/features/design/screens/frame/arrivals.ts";
    const service = "/src/lib/book-service.ts";
    const { arrivingBooks } = await import(arrivals);
    const { addBookFromFile } = await import(service);
    const ids = new Map<string, string>();
    for (const file of await arrivingBooks(["walden", "pride", "moby"])) {
      const book = await addBookFromFile(file);
      ids.set("elements-" + file.name.replace(/\.epub$/, ""), book.id);
    }
    for (const table of ["highlights", "notes"]) {
      await db.table(table).bulkAdd(
        rows.tables[table].map((row: { bookId: string }) => ({
          ...row,
          bookId: ids.get(row.bookId),
        })),
      );
    }
  }, DATABASE_MODULE);
}

export default async function highlightBooks(kit: { page: Page; context: BrowserContext }) {
  await signedOut(kit);
  await kit.page.goto("/");
  await seedHighlightBooks(kit.page);
  // The kit navigates again after this fixture. Let the app finish its
  // initial module imports first, including on a cold WebKit launch.
  await kit.page.getByRole("button", { name: /^Account/ }).waitFor();
}
