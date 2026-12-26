import { readerPath } from "../../src/lib/book-url";
import {
  test,
  expect,
  openLocalBook,
  openReaderTools,
  waitForSheet,
  chooseFirstBook,
  SAMPLE_EPUB_PATH,
  waitForArrival,
  waitForReaderReady,
  nextSpread,
} from "./helpers/fixtures";

for (const mobile of [false, true]) {
  test.describe(mobile ? "mobile removal" : "desktop removal", () => {
    test.use({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 850 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    test("cancel preserves the book and a removed EPUB can be added again", async ({
      page,
      localBook,
    }) => {
      await openLocalBook(page, localBook.id);
      await nextSpread(page);
      if (mobile) {
        await page.touchscreen.tap(195, 350);
        const tools = await openReaderTools(page);
        await tools.getByRole("button", { name: /Reading status/ }).click();
        await waitForSheet(page, "Reading status");
      } else {
        await page.mouse.move(200, 10);
        await page.getByRole("button", { name: "Library", exact: true }).click();
        await expect(page).toHaveURL("/");
      }
      const openConfirmation = async () => {
        if (!mobile) {
          await page.getByRole("heading", { name: /Alice/ }).click({ button: "right" });
          await page.getByRole("menuitem", { name: "Remove book…" }).click();
        } else await page.getByRole("button", { name: "Remove book…", exact: true }).click();
      };
      await openConfirmation();
      const dialog = page.getByRole("dialog", {
        name: "Remove book?",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).not.toBeVisible();
      const exists = () =>
        page.evaluate(async (id) => {
          const path = "/src/lib/db.ts";
          return Boolean(await (await import(path)).getBook(id));
        }, localBook.id);
      expect(await exists()).toBe(true);
      await openConfirmation();
      await dialog.getByRole("button", { name: "Remove book", exact: true }).click();
      await expect.poll(exists).toBe(false);
      await expect(page).toHaveURL(/\/$/);
      const history = () =>
        page.evaluate(async (id) => {
          const path = "/src/lib/db.ts";
          const db = await import(path);
          return {
            sessions: await db.getBookReadingSessions(id),
            checkpoints: await db.getReadingCheckpointsForBook(id),
          };
        }, localBook.id);
      expect(await history()).toEqual({ sessions: [], checkpoints: [] });
      const [picker] = await Promise.all([
        page.waitForEvent("filechooser"),
        chooseFirstBook(page).click(),
      ]);
      await picker.setFiles(SAMPLE_EPUB_PATH);
      const arrival = await waitForArrival(page, { timeout: 10000 });
      expect(await history()).toEqual({ sessions: [], checkpoints: [] });
      await arrival.getByRole("button", { name: "Read now" }).click();
      await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
      await waitForReaderReady(page);
      await expect(page.locator("[data-reader-current-page]").first()).toHaveAttribute(
        "data-reader-current-page",
        "1",
      );
    });
  });
}
