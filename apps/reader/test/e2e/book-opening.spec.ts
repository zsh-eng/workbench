import type { Page } from "@playwright/test";
import { readerPath } from "../../src/lib/book-url";
import { readFile } from "node:fs/promises";
import {
  expect,
  test,
  SAMPLE_EPUB_PATH,
  SAMPLE_BOOK_TITLE,
  waitForReaderReady,
  nextSpread,
  currentPages,
} from "./helpers/fixtures";

// A single column keeps this regression independent of the known two-column
// checkpoint alignment issue.
test.use({ viewport: { width: 800, height: 900 } });

async function progress(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/lib/sync-v2/db.ts";
    const { syncV2Db: db } = await import(path);
    return {
      checkpoints: await db.readingCheckpoints.toArray(),
      sessions: await db.readingSessions.toArray(),
      status: await db.readingState.toArray(),
      trail: localStorage.getItem("reader-jump-history-v1"),
      scroll: localStorage.getItem("reader-scroll-place-v1"),
    };
  });
}

const quote = "Twinkle, twinkle, little bat!";

for (const remoteOnly of [false, true]) {
  test(`opens Highlights target with ${remoteOnly ? "downloaded" : "local"} EPUB bytes`, async ({
    page,
    localBook,
  }) => {
    const sourceFileId = await page.evaluate(
      async ({ bookId, quote, remoteOnly }) => {
        const path = "/src/lib/sync-v2/db.ts";
        const { syncV2Db: db } = await import(path);
        const book = await db.books.get(bookId);
        const entries = await db.bookFiles.byIndex("bookId", bookId);
        let spineItemId = "";
        let startOffset = 0;
        for (const item of book.spine) {
          const href = book.manifest.find((entry: { id: string }) => entry.id === item.idref).href;
          const file = entries.find((entry: { path: string }) => entry.path === href);
          if (!file) continue;
          const doc = new DOMParser().parseFromString(await file.content.text(), "text/html");
          const offset = (doc.body.textContent ?? "").indexOf(quote);
          if (offset >= 0) {
            spineItemId = item.idref;
            startOffset = offset;
            break;
          }
        }
        if (!spineItemId) throw new Error("Fixture target chapter not found");
        await db.highlights.put({
          id: "opening-target",
          bookId,
          spineItemId,
          startOffset,
          endOffset: startOffset + quote.length,
          selectedText: quote,
          textBefore: "",
          textAfter: "",
          color: "yellow",
          createdAt: Date.now(),
          isDeleted: false,
        });
        if (remoteOnly) {
          await db.files.delete(book.sourceFileId);
          await db.bookFiles.deleteByIndex("bookId", bookId);
          await db.bookMaterializations.delete(bookId);
        }
        return book.sourceFileId;
      },
      { bookId: localBook.id, quote, remoteOnly },
    );
    let releaseDownload: () => void = () => {};
    const downloadGate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });
    let requested = false;
    if (remoteOnly) {
      const bytes = await readFile(SAMPLE_EPUB_PATH);
      await page.route(`**/api/files/${sourceFileId}`, async (route) => {
        requested = true;
        await downloadGate;
        await route.fulfill({
          body: bytes,
          contentType: "application/epub+zip",
        });
      });
    }
    const bookUrl = readerPath(localBook.id, "Alice's Adventures in Wonderland");
    const oldPages: string[] = [];
    if (!remoteOnly) {
      await page.goto(bookUrl);
      await waitForReaderReady(page);
      await nextSpread(page);
      oldPages.push(...(await currentPages(page)));
    }
    await page.goto("/highlights");
    const before = await progress(page);
    await page.getByRole("button", { name: `Open at: ${quote}` }).click();
    await expect(page).toHaveURL(bookUrl + "?highlight=opening-target");
    if (remoteOnly) {
      await expect.poll(() => requested).toBe(true);
      await expect(page.locator("[data-reader-page-content]")).toHaveCount(0);
      releaseDownload();
    }
    await waitForReaderReady(page);
    await expect(
      page
        .locator('[data-reader-spread-layer="current"] [data-highlight-id="opening-target"]')
        .first(),
    ).toBeVisible();

    const localState = await page.evaluate(
      async ({ bookId, sourceFileId }) => {
        const path = "/src/lib/sync-v2/db.ts";
        const { syncV2Db: db } = await import(path);
        const marker = await db.bookMaterializations.get(bookId);
        return {
          hasBytes: !!(await db.files.get(sourceFileId)),
          sourceFileId: marker?.sourceFileId,
        };
      },
      { bookId: localBook.id, sourceFileId },
    );
    expect(localState).toEqual({ hasBytes: true, sourceFileId });
    await nextSpread(page);
    const advanced = await currentPages(page);
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    expect(await progress(page)).toEqual(before);
    if (remoteOnly) {
      await page.locator('[data-reader-chrome-rail="top"]').hover();
      await page.getByRole("button", { name: "Read from here" }).click();
      await expect(page).toHaveURL(bookUrl);
      await expect.poll(async () => (await progress(page)).checkpoints.length).toBeGreaterThan(0);
    } else {
      await page.evaluate(() => localStorage.setItem("reader-reading-mode-v1", "scroll"));
      await page.reload();
      const stage = page.locator('[data-reader-scroll-stage="settled"]');
      await expect(stage.locator('[data-highlight-id="opening-target"]').first()).toBeInViewport();
      const start = await stage.evaluate((el) => el.scrollTop);
      await stage.evaluate((el) => el.scrollBy({ top: 500 }));
      await expect.poll(() => stage.evaluate((el) => el.scrollTop)).toBeGreaterThan(start);
      // The stage waits for 180 ms of quiet before publishing a scroll place.
      await page.waitForTimeout(300);
      expect(await progress(page)).toEqual(before);
      await page.evaluate(() => localStorage.setItem("reader-reading-mode-v1", "pages"));
      await page.locator('[data-reader-chrome-rail="top"]').hover();
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      await expect(page).toHaveURL(/\/highlights/);
      await expect(page.locator("[data-reader-header]")).toHaveCount(0);
      expect(await progress(page)).toEqual(before);
      await page.goto(bookUrl + "?highlight=missing");
      await waitForReaderReady(page);
      await expect.poll(() => currentPages(page)).toEqual(oldPages);
      await nextSpread(page);
    }
    await page.goto("/");
    if (!remoteOnly) expect(await progress(page)).toEqual(before);
    await page.getByRole("heading", { name: SAMPLE_BOOK_TITLE }).click();
    await waitForReaderReady(page);
    await expect.poll(() => currentPages(page)).toEqual(remoteOnly ? advanced : oldPages);
  });
}
