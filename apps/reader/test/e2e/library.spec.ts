import { removeLocalCopy } from "./helpers/library-books";
import { readerPath } from "../../src/lib/book-url";
import type { Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFile } from "node:fs/promises";
import {
  chooseFirstBook,
  expect,
  SAMPLE_BOOK_TITLE,
  SAMPLE_EPUB_PATH,
  test,
  waitForArrival,
  waitForReaderReady,
  waitForSheet,
  nextSpread,
  showNotesCapsule,
  turnPastCover,
} from "./helpers/fixtures";

/** What the database holds of books and their files. */
function storedCounts(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/lib/db.ts";
    const { db } = await import(path);
    return {
      books: await db.books.count(),
      bookFiles: await db.bookFiles.count(),
      files: await db.files.count(),
      uploads: await db.fileUploadOperations.count(),
    };
  });
}

test.describe("Library", () => {
  test("the active filter stays visible on return and resize without trapping sideways scroll", async ({
    page,
    localBook: _book,
  }) => {
    await page.setViewportSize({ width: 390, height: 790 });
    await page.goto("/?filter=dnf");
    const row = page.getByRole("group", { name: "Show", exact: true });
    const active = row.getByRole("button", { name: "Did not finish" });
    await expect(active).toHaveAttribute("aria-pressed", "true");
    const clearOfFade = () =>
      active.evaluate((button) => {
        const group = button.parentElement!;
        const right = group.getBoundingClientRect().right - (group.dataset.more ? 20 : 0);
        return button.getBoundingClientRect().right <= right + 1;
      });
    await expect.poll(clearOfFade).toBe(true);
    await expect(active).toBeInViewport({ ratio: 0.99 });
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(active).toBeInViewport({ ratio: 0.99 });
    await expect.poll(clearOfFade).toBe(true);
    await row.evaluate((element) => {
      element.scrollLeft = 0;
    });
    await expect(row.getByRole("button", { name: "All", exact: true })).toBeInViewport({
      ratio: 0.99,
    });
    await expect(active).not.toBeInViewport({ ratio: 0.99 });
  });

  test("imports a book from the file picker and opens it at once", async ({
    page,
    addSampleBook,
  }) => {
    await page.goto("/");
    await addSampleBook();

    const artifacts = await page.evaluate(async () => {
      const readRequest = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("epub-reader-db-v2");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = database.transaction(
        ["books", "files", "bookFiles", "bookMaterializations"],
        "readonly",
      );
      const [books, localFiles, expandedFiles, materializations] = (await Promise.all([
        readRequest(transaction.objectStore("books").getAll()),
        readRequest(transaction.objectStore("files").getAll()),
        readRequest(transaction.objectStore("bookFiles").getAll()),
        readRequest(transaction.objectStore("bookMaterializations").getAll()),
      ])) as Record<string, unknown>[][];
      database.close();

      const book = books.find((row) => row.isDeleted !== true);
      if (!book) throw new Error("Imported Book row was not stored");
      const cover = book.cover as {
        fileId: string;
        blurHash: string | null;
      } | null;
      if (!cover) throw new Error("Imported Book has no cover reference");
      const localCover = localFiles.find((row) => row.id === cover.fileId);
      if (!localCover) throw new Error("Optimized cover file was not stored");
      const coverBlob = localCover.blob as Blob;
      const bitmap = await createImageBitmap(coverBlob);
      const marker = materializations.find((row) => row.bookId === book.id);

      const result = {
        sourceFileId: book.sourceFileId,
        blurHash: cover.blurHash,
        coverType: coverBlob.type,
        coverSize: coverBlob.size,
        coverWidth: bitmap.width,
        coverHeight: bitmap.height,
        expandedFileCount: expandedFiles.filter((row) => row.bookId === book.id).length,
        materializedSourceFileId: marker?.sourceFileId,
        materializationRecipeVersion: marker?.recipeVersion,
      };
      bitmap.close();
      return result;
    });

    expect(artifacts.coverType).toBe("image/webp");
    expect(artifacts.coverSize).toBeGreaterThan(0);
    expect(artifacts.coverWidth).toBe(480);
    expect(artifacts.coverHeight).toBeGreaterThan(0);
    expect(artifacts.blurHash).toHaveLength(28);
    expect(artifacts.expandedFileCount).toBeGreaterThan(0);
    expect(artifacts.materializedSourceFileId).toBe(artifacts.sourceFileId);
    expect(artifacts.materializationRecipeVersion).toBe(1);

    await page.getByRole("heading", { name: SAMPLE_BOOK_TITLE }).click();
    await waitForReaderReady(page);
    await nextSpread(page);
  });

  test("search narrows the page from the title, and typing starts it", async ({
    page,
    localBook,
  }) => {
    expect(localBook.id).toBeTruthy();
    const bookHeading = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
    const searchInput = page.getByRole("searchbox", { name: "Search library" });
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await searchInput.fill("Alice");
    await expect(bookHeading).toBeVisible();
    await expect(page.getByText("1 of 1", { exact: true })).toBeVisible();
    await searchInput.fill("Nonexistent Book");
    await expect(page.getByText("No books match “Nonexistent Book”.")).toBeVisible();
    await expect(bookHeading).not.toBeVisible();
    // Escape clears the search, then closes it.
    await searchInput.press("Escape");
    await expect(searchInput).toHaveValue("");
    await expect(bookHeading).toBeVisible();
    await searchInput.press("Escape");
    await expect(searchInput).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Places" })).toBeVisible();
    await page.keyboard.press("Slash");
    await expect(searchInput).toBeFocused();
    await expect(searchInput).toHaveValue("");
    await searchInput.press("Escape");
    await expect(searchInput).toHaveCount(0);

    // A letter typed on the page starts a search with it.
    await page.keyboard.type("won");
    await expect(searchInput).toBeFocused();
    await expect(searchInput).toHaveValue("won");
    await expect(bookHeading).toBeVisible();
    await searchInput.press("Enter");
    await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
  });
});

test("a book's Read now waits for durable preparation, and the sheet opens nothing by itself", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await chooseFirstBook(page).click();
  await (await chooser).setFiles(SAMPLE_EPUB_PATH);
  const sheet = await waitForArrival(page);
  await expect(page).toHaveURL(/\/$/);
  const prepared = await page.evaluate(async (modulePath) => {
    const { syncV2Db: db } = await import(modulePath);
    const book = await db.books.first();
    const marker = await db.bookMaterializations.get(book.id);
    return {
      id: book.id,
      source: book.sourceFileId,
      markerSource: marker?.sourceFileId,
      entries: (await db.bookFiles.byIndex("bookId", book.id)).length,
    };
  }, "/src/lib/sync-v2/db.ts");
  expect(prepared.markerSource).toBe(prepared.source);
  expect(prepared.entries).toBeGreaterThan(0);
  await sheet.getByRole("button", { name: "Read now", exact: true }).click();
  await expect(page).toHaveURL(readerPath(prepared.id, "Alice's Adventures in Wonderland"));
  await waitForReaderReady(page);
});

test("rating a book from the desktop menu survives cover prefetch and does not finish it", async ({
  page,
  localBook,
}) => {
  const sourceFileId = await removeLocalCopy(page, localBook.id);
  const bytes = await readFile(SAMPLE_EPUB_PATH);
  await page.route(`**/api/files/${sourceFileId}`, (route) =>
    route.fulfill({ body: bytes, contentType: "application/epub+zip" }),
  );
  await page.goto("/");
  const book = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  await book.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rate book…" }).click();
  const dialog = page.getByRole("dialog", { name: "Your rating" });
  await dialog.getByRole("button", { name: "4 stars" }).press("Enter");
  await expect(dialog.getByRole("button", { name: "Clear rating" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const prepared = () =>
    page.evaluate(async (id) => {
      const path = "/src/lib/sync-v2/db.ts";
      const { syncV2Db: db } = await import(path);
      return (await db.bookMaterializations.get(id))?.sourceFileId;
    }, localBook.id);
  await page.mouse.move(8, 8);
  expect(await prepared()).toBeUndefined();
  await book.hover();
  await expect.poll(prepared).toBe(sourceFileId);
  await book.click({ button: "right" });
  await expect(page.getByRole("menuitemradio", { name: "Want to read" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByRole("menuitem", { name: "Edit rating…" }).click();
  await expect(dialog.getByRole("button", { name: "4 stars" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    await page.evaluate(async (id) => {
      const path = "/src/lib/db.ts";
      return (await import(path)).getReadingStatus(id);
    }, localBook.id),
  ).toBeNull();
});

async function fillLibrary(page: Page, id: string) {
  await page.evaluate(async (id) => {
    const { syncV2Db: db } = await import("/src/lib/sync-v2/db.ts");
    const book = (await db.books.get(id))!;
    await db.books.bulkPut(
      Array.from({ length: 30 }, (_, index) => ({
        ...book,
        id: `${id}-shelf-${index}`,
        sourceFileId: `xxh64:${index.toString(16).padStart(16, "0")}` as typeof book.sourceFileId,
        title: `Shelf copy ${index + 1}`,
        dateAdded: book.dateAdded + index + 1,
      })),
    );
  }, id);
}

test("a fast sweep lifts each cover and a stationary pointer follows the scrolling grid", async ({
  page,
  localBook,
}) => {
  await fillLibrary(page, localBook.id);
  const covers = page.locator('[data-cover-item="tile"] [data-jacket]');
  await expect(covers).toHaveCount(31);
  const boxes = await covers.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().toJSON()),
  );
  const row = boxes.filter((box) => box.top === boxes[0].top);
  expect(row.length).toBeGreaterThan(3);
  const first = row[0];
  const x = first.left + first.width / 2;
  const y = first.top + first.height / 2;
  const last = row[row.length - 1];
  // Just two samples in the margin. Even books without a pointermove
  // of their own should rise as the pointer crosses them.
  await page.mouse.move(x, first.top - 5);
  await page.mouse.move(last.left + last.width / 2, first.top - 5);
  await expect
    .poll(
      () =>
        covers.evaluateAll(
          (items, count) =>
            items
              .slice(0, count)
              .map((node) => Number((node as HTMLElement).style.getPropertyValue("--lift")) > 0),
          row.length,
        ),
      { intervals: [16, 32] },
    )
    .toEqual(row.map(() => true));
  const gap = (first.right + row[1].left) / 2;
  const lifted = (i: number) =>
    expect
      .poll(() =>
        covers
          .nth(i)
          .evaluate((node) => Number((node as HTMLElement).style.getPropertyValue("--lift"))),
      )
      .toBeGreaterThan(0.85);
  await page.mouse.move(gap - 1, y);
  await lifted(0);
  await page.mouse.move(gap + 1, y);
  await lifted(1);
  await page.evaluate(() => window.scrollBy(0, 30));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await lifted(1);
  await page.evaluate((d) => window.scrollTo(0, d), boxes[row.length].top - first.top);
  await lifted(row.length + 1);
  await page.mouse.move(1, 1);
  await expect(page.locator("[data-tilting]")).toHaveCount(0);
});

test("a right-clicked book menu stays open when the pointer crosses and leaves it", async ({
  page,
  localBook: _book,
}) => {
  const book = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  const cover = page.locator('[data-jacket="quiet"]').first();
  const menu = page.getByRole("menu");
  const item = menu.getByRole("menuitemradio", { name: "Reading", exact: true });
  await cover.hover({ position: { x: 18, y: 30 } });
  await expect(cover).toHaveAttribute("data-tilting", "");
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "right" });
  await item.hover();
  await page.mouse.move(8, 8);
  // The menu fades out on close. Check after the hover and exit delays.
  await page.waitForTimeout(500);
  await expect(menu).toBeVisible();
  await expect(cover).toHaveAttribute("data-tilting", "");
  await page.mouse.click(8, 8);
  await expect(menu).toBeHidden();
  await expect(cover).not.toHaveAttribute("data-tilting", "");

  await book.click({ button: "right" });
  await expect(item).toBeVisible();
  await expect(cover).toHaveAttribute("data-tilting", "");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(cover).not.toHaveAttribute("data-tilting", "");
  await expect(book).toBeVisible();
});

test("a preview hinges under a stationary pointer when opened with Space", async ({
  page,
  localBook: _book,
}) => {
  const link = page.getByRole("link", { name: /^Open Alice/ }).first();
  await link.focus();
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.keyboard.press("Space");
  const hinge = page.locator('[data-jacket="hinge"]');
  await expect(hinge).toBeVisible();
  await expect
    .poll(() =>
      hinge.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue("--opening"))),
    )
    .toBeLessThan(-10);
  await page.mouse.move(5, 5);
  await expect(hinge).not.toHaveAttribute("data-tilting", "");
});

test("a cover lifts from its margin, previews from the menu or Space, and respects reduced motion", async ({
  page,
  localBook: _book,
}) => {
  const link = page.getByRole("link", { name: /^Open Alice/ }).first();
  const cover = link.locator('[data-jacket="quiet"]');
  const preview = page.getByRole("dialog", { name: /^Cover of Alice/ });
  await expect(cover).toBeVisible();
  await expect(cover.locator("img")).toBeVisible();
  await expect(cover.locator("canvas[data-blur-hash]")).toHaveCount(0);
  const box = (await cover.boundingBox())!;
  await page.mouse.move(box.x - 5, box.y + 50);
  await expect(cover).toHaveAttribute("data-tilting", "");
  await page.evaluate(() => {
    const flights: string[] = [];
    document.addEventListener("transitionrun", (e) => {
      if (
        e.propertyName !== "transform" ||
        !(e.target instanceof Element) ||
        !e.target.matches(".cover-flight")
      )
        return;
      flights.push(e.target.closest("[data-ending-style]") ? "return" : "open");
      document.body.dataset.flights = flights.join(",");
    });
  });
  await cover.click({ button: "right" });
  await page.getByRole("menuitem", { name: /Preview cover/ }).click();
  await expect(preview).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-flights", "open");
  await expect(page.locator("[data-cover-origin]")).toHaveCSS("opacity", "0");
  const hinge = preview.locator('[data-jacket="hinge"]');
  const spineVisible = () =>
    hinge
      .locator(":scope > *")
      .first()
      .evaluate((face) => {
        const style = getComputedStyle(face, "::before");
        return (
          style.content !== "none" &&
          style.backgroundImage.includes("linear-gradient") &&
          style.opacity === "1"
        );
      });
  await page.mouse.move(8, 8);
  await expect(hinge).not.toHaveAttribute("data-tilting", "");
  expect(await spineVisible()).toBe(true);
  await hinge.hover();
  await expect(hinge).toHaveAttribute("data-tilting", "");
  expect(await spineVisible()).toBe(true);
  await page.mouse.move(8, 8);
  await expect(hinge).not.toHaveAttribute("data-tilting", "");
  expect(await spineVisible()).toBe(true);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(link).toBeFocused();
  await expect(page.locator("body")).toHaveAttribute("data-flights", "open,return");
  await expect(link.locator("[data-preview-source]")).toHaveCSS("opacity", "1");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await link.press("Space");
  await expect(preview).toBeVisible();
  await hinge.hover();
  expect(await spineVisible()).toBe(true);
  await page.mouse.click(8, 8);
  await expect(preview).toBeHidden();
  await cover.hover();
  await expect(page.locator("[data-tilting]")).toHaveCount(0);
  await expect(link).toBeFocused();
});

test("a narrow desktop shelf leaves room for ratings and actions below the cover", async ({
  page,
  localBook: _book,
}) => {
  await page.setViewportSize({ width: 520, height: 810 });
  const actions = page.getByRole("button", { name: /^Actions for Alice/ });
  await actions.click();
  await page.getByRole("menuitemradio", { name: "Reading", exact: true }).click();
  const shelf = page.getByRole("region", { name: "Reading" });
  await expect(shelf).toBeVisible();
  await actions.click();
  await page.getByRole("menuitem", { name: "Rate book…" }).click();
  const dialog = page.getByRole("dialog", { name: "Your rating" });
  await dialog.getByRole("button", { name: "5 stars" }).click();
  await expect(dialog.getByRole("button", { name: "Clear rating" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const stars = shelf.getByRole("img", { name: /Rated 5/ });
  await expect(stars).toBeVisible();
  const button = (await actions.boundingBox())!;
  const cover = (await shelf.locator("[data-jacket]").boundingBox())!;
  const rating = (await stars.boundingBox())!;
  expect(button.y).toBeGreaterThanOrEqual(cover.y + cover.height);
  expect(rating.y).toBeGreaterThanOrEqual(button.y + button.height);
});

test("updates reading status and library placement while offline", async ({
  page,
  localBook,
  context,
}) => {
  await context.setOffline(true);
  const book = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  const shelf = page.getByRole("region", { name: "Reading" });
  await book.click({ button: "right" });
  await page.getByRole("menuitemradio", { name: "Reading", exact: true }).click();
  // A book you are reading shows once, on the shelf.
  await expect(shelf.getByRole("heading", { name: SAMPLE_BOOK_TITLE })).toBeVisible();
  await expect(book).toHaveCount(1);
  await book.click({ button: "right" });
  await page.getByRole("menuitemradio", { name: "Finished", exact: true }).click();
  await expect(shelf).not.toBeVisible();
  await page.getByRole("button", { name: "Finished", exact: true }).click();
  await expect(book).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const modulePath = "/src/lib/db.ts";
        return (await import(modulePath)).getReadingStatus(id);
      }, localBook.id),
    )
    .toBe("finished");
});

test("a file dropped on the Library that is no book says why, and leaves nothing behind", async ({
  page,
  localBook,
}) => {
  void localBook;
  const before = await storedCounts(page);
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([new TextEncoder().encode("invalid EPUB")], "broken.epub", {
        type: "application/epub+zip",
      }),
    );
    return transfer;
  });
  await page
    .getByRole("heading", { name: SAMPLE_BOOK_TITLE })
    .dispatchEvent("drop", { dataTransfer });
  await dataTransfer.dispose();

  // The arrival notice says what the file is and what to do.
  const notice = page.locator('[data-arrival-notice="failed"]');
  await expect(notice.getByText("Not an EPUB", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(notice.locator("[data-arrival-detail]")).toContainText(
    "another kind of file, such as a PDF, MOBI or AZW",
  );
  await expect(page).toHaveURL("/");
  // The file left nothing: no stored bytes, rows or upload.
  expect(await storedCounts(page)).toEqual(before);
});

test("a full disk says so, leaves nothing behind, and Try again adds the book", async ({
  page,
}) => {
  await page.goto("/");
  // The next write of a book's files fails as a full disk does.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name !== "bookFiles") return put.apply(this, args);
      IDBObjectStore.prototype.put = put;
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
  });
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    chooseFirstBook(page).click(),
  ]);
  await chooser.setFiles(SAMPLE_EPUB_PATH);

  const failed = page.locator('[data-arrival-notice="failed"]');
  await expect(failed.getByText("Not enough storage")).toBeVisible({
    timeout: 30_000,
  });
  await expect(failed.locator("[data-arrival-detail]")).toContainText(
    "Free up some space, then try again.",
  );
  expect(await storedCounts(page)).toEqual({
    books: 0,
    bookFiles: 0,
    files: 0,
    uploads: 0,
  });

  // The same notice tries again and says how it went.
  await failed.getByRole("button", { name: "Try again", exact: true }).click();
  await waitForArrival(page);
  await expect(page.locator(".lift-toast")).toHaveCount(0);
  expect(await storedCounts(page)).toMatchObject({ books: 1 });
});

test("reports mixed multi-file import outcomes without opening a book", async ({ page }) => {
  const original = await readFile(SAMPLE_EPUB_PATH);
  const entries = unzipSync(original);
  const opf = Object.keys(entries).find((path) => path.endsWith(".opf"))!;
  entries[opf] = strToU8(
    strFromU8(entries[opf]).replaceAll("Alice's Adventures in Wonderland", "Second fixture book"),
  );
  const second = Buffer.from(zipSync(entries));
  await page.goto("/");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    chooseFirstBook(page).click(),
  ]);
  await chooser.setFiles([
    { name: "sample.epub", mimeType: "application/epub+zip", buffer: original },
    { name: "second.epub", mimeType: "application/epub+zip", buffer: second },
    {
      name: "duplicate.epub",
      mimeType: "application/epub+zip",
      buffer: original,
    },
    {
      name: "broken.epub",
      mimeType: "application/epub+zip",
      buffer: Buffer.from("invalid"),
    },
    {
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("ignored"),
    },
  ]);
  await expect(
    page.getByText("2 added, 1 already in your library, 2 couldn’t be added."),
  ).toBeVisible();
  await expect(page).toHaveURL("/");
  // See why says, for each file, why it was not added: on a wide window
  // in a dialog in the middle, not a sheet.
  await page.getByRole("button", { name: "See why", exact: true }).click();
  const why = await waitForSheet(page, "3 files weren’t added");
  await expect(why).toHaveAttribute("data-slot", "dialog-content");
  await expect(why.locator("[data-import-outcome]")).toHaveText([
    /^duplicate\.epubAlready in your library/,
    /^broken\.epubNot an EPUB/,
    /^notes\.txtNot an EPUB/,
  ]);
  const count = await page.evaluate(async () => {
    const path = "/src/lib/db.ts";
    return (await (await import(path)).getAllBooks()).length;
  });
  expect(count).toBe(2);
});

for (const phone of [false, true])
  test.describe(phone ? "phone" : "desktop", () => {
    test.use(
      phone
        ? {
            viewport: { width: 390, height: 844 },
            hasTouch: true,
            isMobile: true,
          }
        : { viewport: { width: 1280, height: 800 } },
    );
    test("one button opens and closes the search, and nothing of it stays behind", async ({
      page,
      localBook,
    }) => {
      expect(localBook.id).toBeTruthy();
      const toggle = page
        .locator("header")
        .getByRole("button", { name: /^(Search|Close search)$/ });
      const press = () => (phone ? toggle.tap() : toggle.click());
      await expect(toggle).toHaveAccessibleName("Search");
      await toggle.evaluate((button) => {
        (window as { searchToggle?: Element }).searchToggle = button;
      });
      const sameButton = () =>
        toggle.evaluate((button) => button === (window as { searchToggle?: Element }).searchToggle);

      await press();
      await expect(page.getByRole("searchbox", { name: "Search library" })).toBeFocused();
      // Counted at once, without waiting: a leaving control counts too.
      expect(await toggle.count()).toBe(1);
      await expect(toggle).toHaveAccessibleName("Close search");
      expect(await sameButton()).toBe(true);

      await press();
      expect(await toggle.count()).toBe(1);
      await expect(toggle).toHaveAccessibleName("Search");
      expect(await sameButton()).toBe(true);
      await expect(page.getByRole("navigation", { name: "Places" })).toBeVisible();
    });
    test("returning from a book restores the Library scroll position", async ({
      page,
      localBook,
    }) => {
      // Newer copies sort first, so the original book sits below the fold.
      await fillLibrary(page, localBook.id);
      const original = page.getByRole("link", { name: /^Open Alice/ });
      await original.scrollIntoViewIfNeeded();
      const before = await page.evaluate(() => Math.round(window.scrollY));
      expect(before).toBeGreaterThan(400);
      // A phone has no pointer to rest over a book and prefetch it.
      if (phone) await original.tap();
      else await original.click();
      await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
      await waitForReaderReady(page);
      if (phone) {
        // A center tap on the illustrated cover opens its lightbox.
        await turnPastCover(page);
        await showNotesCapsule(page);
        await page.getByRole("button", { name: "Back to library" }).tap();
      } else await page.goBack();
      await expect(page).toHaveURL("/");
      await expect(original).toBeVisible();
      await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(before);
    });
  });

test("Library links restore filters and view without rewriting preferences", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  await page.goto("/?filter=finished&layout=list&sort=title");
  const shown = page.getByRole("group", { name: "Show" });
  const all = shown.getByRole("button", { name: "All", exact: true });
  const finished = shown.getByRole("button", { name: "Finished", exact: true });
  await expect(finished).toHaveAttribute("aria-pressed", "true");
  await all.click();
  await expect(page).toHaveURL("/?layout=list&sort=title");
  await page.reload();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  const menu = page.getByRole("button", { name: "Sort and layout", exact: true });
  await menu.click();
  for (const name of ["Title", "List"])
    await expect(page.getByRole("menuitemradio", { name, exact: true })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  await page.keyboard.press("Escape");
  await page.goto("/");
  await menu.click();
  for (const name of ["Date added", "Covers"])
    await expect(page.getByRole("menuitemradio", { name, exact: true })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  await page.getByRole("menuitemradio", { name: "Author", exact: true }).click();
  await expect(page).toHaveURL("/?sort=author");
  await page.keyboard.press("Escape");
  await finished.click();
  await expect(page).toHaveURL("/?sort=author&filter=finished");
  await page.reload();
  await expect(finished).toHaveAttribute("aria-pressed", "true");
});

test("a deliberate reread preserves the first finish in Journal", async ({ page, localBook }) => {
  expect(localBook.id).toBeTruthy();
  const book = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  const set = async (name: string) => {
    await book.click({ button: "right" });
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  };
  await set("Reading");
  await expect(page.getByRole("region", { name: "Reading" })).toBeVisible();
  await set("Finished");
  await expect(page.getByRole("region", { name: "Reading" })).not.toBeVisible();
  await page.reload();
  await set("Reading");
  await expect(page.getByRole("region", { name: "Reading" })).toBeVisible();
  await set("Finished");
  await expect(page.getByRole("region", { name: "Reading" })).not.toBeVisible();
  await page.goto("/journal?view=books");
  await expect(page.locator(".jr-item").filter({ hasText: SAMPLE_BOOK_TITLE })).toContainText(
    "Read twice",
  );
  await expect(page.getByText("Reader · Finished rereading")).toBeVisible();
  await page.getByRole("button", { name: "Statistics", exact: true }).click();
  await expect(page.getByText("1 reread", { exact: true })).toBeVisible();
});

test("Archive keeps a reading book off the shelf until restored", async ({
  page,
  localBook: _book,
}) => {
  const menu = page.getByRole("button", { name: /Actions for Alice/ });
  const reading = page.getByRole("region", { name: "Reading", exact: true });
  const archive = page.getByRole("button", { name: "Archive", exact: true });
  await menu.click();
  await page.getByRole("menuitemradio", { name: "Reading", exact: true }).click();
  await expect(reading).toBeVisible();
  await menu.click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(reading).toHaveCount(0);
  await expect(menu).toHaveCount(0);
  await archive.click();
  await expect(menu).toBeVisible();
  await page.reload();
  await expect(archive).toHaveAttribute("aria-pressed", "true");
  await expect(reading).toHaveCount(0);
  await menu.click();
  await expect(page.getByRole("menuitemradio", { name: "Reading", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByRole("menuitem", { name: "Move to Library" }).click();
  await expect(menu).toHaveCount(0);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(reading).toBeVisible();
});

test("Archive imports land directly on that shelf and stay there on reload", async ({ page }) => {
  await page.goto("/?filter=archive");
  const [picker] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add to Archive" }).click(),
  ]);
  await picker.setFiles(SAMPLE_EPUB_PATH);
  const title = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  await expect(title).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Archive", exact: true })).toBeVisible();
  await expect(title).toHaveCount(0);
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(title).toBeVisible();
});

test("a passage in Library opens that text and Back restores the search", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search library" });
  await field.fill('"white rabbit"');
  await expect(page.locator(".preview-quote")).toHaveCount(0);
  await page.getByRole("button", { name: /Search inside all books/ }).click();
  await expect(field).toHaveValue('"white rabbit"');
  const excerpt = page.locator(".preview-quote").first();
  await expect(excerpt.locator("mark").first()).toHaveText(/white rabbit/i);
  await field.fill("c");
  await expect(excerpt.locator("mark").first()).toHaveText(/white rabbit/i);
  await field.press("Enter");
  await expect(excerpt.locator("mark").first()).toHaveText(/^c$/i);
  await field.fill('"dINah"');
  await expect(excerpt.locator("mark").first()).toHaveText("Dinah");
  await page.getByRole("button", { name: "Match case" }).click();
  await expect(page.getByText(/No passages match/)).toBeVisible();
  await field.fill('"Dinah"');
  // Even a one-frame jump from the saved page is distracting and
  // could briefly expose a later passage.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const first = document.querySelector(
        '[data-reader-spread-layer="current"] [data-reader-page-content]',
      );
      if (!first) return;
      observer.disconnect();
      const spread = first.closest('[data-reader-spread-layer="current"]');
      Object.assign(window, { firstSpread: spread?.textContent });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await excerpt.click();
  const peek = page.getByRole("dialog", { name: "Passage preview" });
  await expect(peek.locator("mark")).toHaveText("Dinah");
  await expect(peek.getByRole("button", { name: "Next passage" })).toBeVisible();
  await expect(page.getByTestId("search-stepper")).toHaveCount(0);
  await peek.getByRole("button", { name: "Open in Reader" }).click();
  await expect(page.getByTestId("search-stepper")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(CSS.highlights.get("reader-search-active") ?? [])
          .map((r) => r.toString())
          .join(""),
      ),
    )
    .toContain("Dinah");
  expect(
    await page.evaluate(() => (window as Window & { firstSpread?: string }).firstSpread),
  ).toContain("Dinah");
  await page.goBack();
  await expect(field).toHaveValue('"Dinah"');
  await expect(field).toBeFocused();
  await expect(page.getByRole("button", { name: "Match case" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(excerpt).toBeVisible();
});

test("removing a local copy retires its passages and preserves title search", async ({
  page,
  localBook,
}) => {
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search library" });
  await field.fill('"Dinah"');
  await field.press("Control+Shift+f");
  await expect(page.locator(".preview-quote").first()).toBeVisible();
  await removeLocalCopy(page, localBook.id);
  await expect(page.locator(".preview-quote")).toHaveCount(0);
  await page.getByRole("button", { name: "Search titles and authors" }).click();
  await field.fill("Wonderland");
  await expect(page.getByRole("heading", { name: SAMPLE_BOOK_TITLE })).toBeVisible();
});

test.describe("Phone library search", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("switch scope, expand passages and return to the same group", async ({
    page,
    localBook,
  }) => {
    expect(localBook.id).toBeTruthy();
    await page.getByRole("button", { name: "Search", exact: true }).tap();
    const field = page.getByRole("searchbox", { name: "Search library" });
    const inside = page.getByRole("button", { name: /Search inside all books/ });
    await expect(inside).toBeVisible();
    await field.fill("rabbit");
    await field.fill("c");
    await inside.tap();
    await expect(page.locator(".match-excerpt mark").first()).toHaveText(/^c$/i);
    await page.getByRole("button", { name: "Search titles and authors" }).tap();
    await field.fill("rabbit");
    await expect(page.locator(".match-excerpt")).toHaveCount(0);
    await inside.tap();
    await expect(field).toHaveValue("rabbit");
    const excerpts = page.locator(".match-excerpt");
    await expect(excerpts).toHaveCount(2);
    await page.getByRole("button", { name: /^Show (?:\d+ )?more$/ }).tap();
    await expect(excerpts.nth(5)).toBeVisible();
    await excerpts.nth(5).scrollIntoViewIfNeeded();
    const y = await page.evaluate(() => scrollY);
    await excerpts.nth(5).tap();
    const peek = page.getByRole("dialog", { name: "Passage preview" });
    await expect(peek.locator("mark")).toBeInViewport();
    await expect(peek).toContainText("6 of");
    const overlay = page.locator(".detent-sheet-overlay").filter({ has: peek });
    const open = peek.getByRole("button", { name: "Open in Reader" });
    await expect(overlay).toHaveAttribute("data-detent", "detent 1");
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(peek.locator("mark")).toBeInViewport();
    await peek.getByRole("button", { name: "Expand preview" }).tap();
    await expect(overlay).toHaveAttribute("data-detent", "full");
    await expect(peek.locator("mark")).toBeInViewport();
    await expect(open).toBeInViewport({ ratio: 1 });
    await peek.getByRole("button", { name: "Collapse preview" }).tap();
    await expect(overlay).toHaveAttribute("data-detent", "detent 1");
    await peek.getByRole("button", { name: "Next passage" }).tap();
    await expect(peek).toContainText("7 of");
    await peek.getByRole("button", { name: "Previous passage" }).tap();
    await expect(peek).toContainText("6 of");
    await peek.getByRole("button", { name: "Close preview" }).tap();
    await expect(peek).toHaveCount(0);
    await expect(field).toHaveValue("rabbit");
    await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
    await excerpts.nth(5).tap();
    await peek.getByRole("button", { name: "Open in Reader" }).tap();
    await expect(page.getByTestId("search-stepper")).toBeVisible();
    await page.goBack();
    await expect(excerpts.nth(5)).toBeVisible();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
    await page.getByRole("button", { name: "Search titles and authors" }).tap();
    await expect(field).toHaveValue("rabbit");
    await expect(excerpts).toHaveCount(0);
    await field.fill("Alice");
    await expect(page.getByRole("heading", { name: SAMPLE_BOOK_TITLE })).toBeVisible();
  });
});
