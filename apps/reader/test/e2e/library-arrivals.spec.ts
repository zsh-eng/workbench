import { readerPath } from "../../src/lib/book-url";
import type { Locator, Page } from "@playwright/test";
import { holdJacket } from "./kit/slow-arrival";
import { epubVariant } from "./helpers/epub-variants";
import {
  expect,
  SAMPLE_BOOK_TITLE,
  SAMPLE_EPUB_PATH,
  test,
  waitForArrival,
  waitForReaderReady,
  waitForSheet,
  waitForSheetToRest,
} from "./helpers/fixtures";

// Arriving books: each added book holds its place in the Library at once
// and its cover develops as it is prepared. The arrival draws with
// WebGL, which headless Chromium has only through its software GPU. The
// tests run on a phone, where one book arrives in a sheet, and at the end
// on a wide window, where it arrives with a notice.
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  launchOptions: {
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

const READY = { timeout: 30_000 };

/**
 * Before the app loads, sorts by date added in covers, and records what
 * the page shows on the way: the most places held at one time, each look an arriving cover
 * took, whether a drawing canvas was ever made, and whether the arrival
 * sheet opened.
 */
async function watchArrivals(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "reader-library-view-v1",
      JSON.stringify({ sort: "added", layout: "covers" }),
    );
    const seen = {
      places: 0,
      looks: [] as string[],
      canvas: false,
      sheet: false,
      unpainted: false,
      firstTitle: null as string | null,
    };
    Object.assign(window, { __arrivalsSeen: seen });
    new MutationObserver(() => {
      const places = document.querySelectorAll("[data-arrival-tile]").length;
      seen.places = Math.max(seen.places, places);
      for (const cover of document.querySelectorAll("[data-arrival-look]")) {
        const look = cover.getAttribute("data-arrival-look")!;
        if (!seen.looks.includes(look)) seen.looks.push(look);
      }
      if (document.querySelector("[data-arrival-canvas]")) seen.canvas = true;
      const sheet = document.querySelector("[data-arrival-sheet]");
      if (sheet) {
        seen.sheet = true;
        seen.firstTitle ??= sheet.querySelector("h2")?.textContent ?? null;
        if (sheet.querySelector("canvas:not([data-painted])")) seen.unpainted = true;
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-arrival-look"],
    });
  });
}

function seen(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __arrivalsSeen: {
            places: number;
            looks: string[];
            canvas: boolean;
            sheet: boolean;
            unpainted: boolean;
            firstTitle: string | null;
          };
        }
      ).__arrivalsSeen,
  );
}

/** Distinct books made from the sample: odd ones keep its cover, even ones have none. */
function books(titles: string[]) {
  return titles.map((title, index) =>
    epubVariant({
      name: `arrival-${index + 1}`,
      title,
      author: "Test Author",
      cover: index % 2 === 0 ? undefined : null,
    }),
  );
}

async function chooseFiles(page: Page, files: ReturnType<typeof books> | string) {
  // The home page offers Open a book; an empty Library, Choose EPUB files;
  // one with books, Add books.
  const add = page
    .getByRole("button", {
      name: /^(Open a book|Choose EPUB files|Add books)$/,
    })
    .first();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), add.click()]);
  await chooser.setFiles(files);
}

async function shelfTitles(page: Page) {
  return page.getByRole("heading", { level: 3, name: /^Arriving book / }).allInnerTexts();
}

test("a batch holds every place at once and ends with each book on the shelf in order", async ({
  page,
}) => {
  const titles = [1, 2, 3, 4, 5].map((n) => `Arriving book ${n}`);
  await watchArrivals(page);
  await page.goto("/");

  await chooseFiles(page, books(titles));

  await expect(page.getByText("Added 5 books.", { exact: true })).toBeVisible(READY);
  expect(await shelfTitles(page)).toEqual(titles);
  // The places came together, before any book was ready, and a batch
  // stays in the grid.
  expect((await seen(page)).places).toBe(5);
  expect((await seen(page)).sheet).toBe(false);
  // The places leave once the books stand in them.
  await expect(page.locator("[data-arrival-tile]")).toHaveCount(0, READY);
  expect(await shelfTitles(page)).toEqual(titles);
});

test("one book arrives in the arrival sheet, and Read now opens it", async ({ page }) => {
  await watchArrivals(page);
  await page.goto("/");

  await chooseFiles(page, books(["Arriving book 1"]));

  const sheet = page.locator("[data-arrival-sheet]");
  await expect(sheet.getByRole("heading", { name: "Arriving book 1" })).toBeVisible(READY);
  const read = sheet.getByRole("button", { name: "Read now" });
  await expect(read).toBeEnabled(READY);
  expect(await seen(page)).toMatchObject({ firstTitle: "Arriving book 1", unpainted: false });
  // The sheet is the confirmation: no toast, no dialog.
  await expect(page.getByText("Added 1 book.", { exact: true })).toHaveCount(0);

  // A tap waits for the sheet to hold still, as a finger would.
  await waitForSheetToRest(await waitForSheet(page, "In your library", READY));
  await read.click();
  await expect(page).toHaveURL(/\/reader\//);
  await waitForReaderReady(page);
});

test("a slow jacket shows only progress until the complete book can enter", async ({ page }) => {
  const release = await holdJacket(page);
  await watchArrivals(page);
  await page.goto("/");
  try {
    await chooseFiles(page, books(["Arriving book 1"]));
    const waiting = page.locator('[data-arrival-sheet="waiting"]');
    await expect(waiting.getByRole("status")).toHaveText("Adding to your library");
    await expect(waiting.locator("button, canvas, h2")).toHaveCount(0);
  } finally {
    // Finish during entry. Only the completed sheet needs to come to rest.
    release();
  }
  const sheet = await waitForArrival(page);
  await expect(sheet.locator("canvas[data-painted]")).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "Arriving book 1" })).toBeVisible();
  expect(await seen(page)).toMatchObject({ firstTitle: "Arriving book 1", unpainted: false });
});

test("a stalled jacket cannot block reading a saved book", async ({ page }) => {
  const release = await holdJacket(page);
  await page.goto("/");
  try {
    await chooseFiles(page, books(["Arriving book 1"]));
    const sheet = await waitForArrival(page);
    await expect(sheet.locator("canvas")).toHaveCount(0);
    await expect(
      sheet.getByRole("button", { name: "Open Arriving book 1" }).locator("img"),
    ).toBeVisible();
    await sheet.getByRole("button", { name: "Read now" }).tap();
    await waitForReaderReady(page);
  } finally {
    release();
  }
});

test("a white-edged jacket glides closed into the reading prompt", async ({ page }) => {
  await watchArrivals(page);
  await page.goto("/");
  const title = "White jacket";
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 480;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 300, 480);
    ctx.fillStyle = "black";
    ctx.fillRect(35, 65, 230, 350);
    return canvas.toDataURL().split(",")[1]!;
  });
  await chooseFiles(page, [
    epubVariant({
      name: "white",
      title,
      author: "Author",
      cover: { bytes: Buffer.from(bytes, "base64"), mediaType: "image/png" },
    }),
  ]);
  const sheet = await waitForArrival(page);
  const button = sheet.getByRole("button", { name: `Open ${title}` });
  const canvas = button.locator("canvas[data-painted]");
  await expect(canvas).toBeVisible(READY);
  // Sample the exposed spine and black centre at the start and after the
  // old automatic flip would have run. An open page has no black centre.
  const closed = (target: Locator) =>
    target.evaluate((node: HTMLCanvasElement) => {
      const ctx = node.getContext("2d")!;
      const pixel = (x: number) =>
        ctx.getImageData(node.width * x, node.height * 0.4, 1, 1).data[0]!;
      return pixel(0.25) > 225 && pixel(0.5) < 60;
    });
  expect(await closed(canvas)).toBe(true);
  await page.waitForTimeout(1200);
  expect(await closed(canvas)).toBe(true);
  // Sample in the page so a slow automation round trip cannot miss the flight.
  const [sample] = await Promise.all([
    page.waitForFunction(
      () => {
        const node = document.querySelector<HTMLCanvasElement>("[data-arrival-flight] canvas");
        const glide = node?.getAnimations()[0];
        if (!node || !glide) return;
        const ctx = node.getContext("2d")!;
        const centre = ctx.getImageData(node.width / 2, node.height * 0.4, 1, 1).data[0]!;
        return glide.finished.then(() => {
          const { x, y, width } = node.getBoundingClientRect();
          return { x, y, width, centre };
        });
      },
      undefined,
      { timeout: 5000 },
    ),
    button.tap(),
  ]);
  const landing = (await sample.jsonValue())!;
  expect(landing.centre).toBeLessThan(60);
  expect(landing.width).toBeLessThan(100);
  await waitForReaderReady(page);
  await expect(page.locator("[data-arrival-flight]")).toHaveCount(0);
  await expect(page.locator("[data-reader-ready]")).toBeVisible();
  const prompt = page.locator("[data-reader-status-prompt][data-arrived]");
  const miniature = prompt.locator("canvas");
  await expect(miniature).toBeVisible();
  expect(await closed(miniature)).toBe(true);
  const box = (await miniature.boundingBox())!;
  expect(box.width).toBeCloseTo(landing.width, 0);
  expect(box.x).toBeCloseTo(landing.x, 0);
  expect(box.y).toBeCloseTo(landing.y, 0);
  await prompt.getByRole("button", { name: "Mark as reading" }).tap();
  await expect(prompt.getByRole("status")).toHaveText("Reading");
});

test.describe("a narrow window with a mouse", () => {
  test.use({ isMobile: false, hasTouch: false });

  test("a single page receives one closed jacket before the footer rises", async ({ page }) => {
    await watchArrivals(page);
    await page.goto("/");
    await chooseFiles(page, [
      epubVariant({
        name: "single-page",
        title: "One page",
        author: "Author",
        documents: {
          "OEBPS/content.opf": (opf) =>
            opf.replace(
              /<spine[^>]*>[\s\S]*?<\/spine>/,
              '<spine><itemref idref="coverpage-wrapper"/></spine>',
            ),
        },
      }),
    ]);
    const sheet = await waitForArrival(page);
    await expect(sheet.locator("canvas[data-painted]")).toBeVisible();
    await sheet.getByRole("button", { name: "Read now" }).click();
    await expect(page.locator("[data-arrival-flight]")).toBeVisible();
    await expect(page.locator("[data-reader-footer]")).toHaveCount(0);
    await waitForReaderReady(page);
    await expect(page.locator("[data-arrival-flight]")).toHaveCount(0);
    const prompt = page.locator("[data-reader-status-prompt][data-arrived]");
    await expect(prompt.getByRole("button", { name: "Mark as finished" })).toBeVisible();
    await expect(prompt.locator("canvas")).toBeVisible();
    await expect(page.locator("[data-reader-footer]")).toBeVisible();
  });
});

test("closing the sheet early leaves the book arriving in its place", async ({
  page,
  localBook,
}) => {
  void localBook;
  await watchArrivals(page);
  const release = await holdJacket(page);
  await page.reload();
  try {
    await chooseFiles(page, books(["Arriving book 1"]));
    // The backdrop takes taps as soon as the progress sheet enters.
    await expect(page.locator('[data-arrival-sheet="waiting"]')).toBeVisible(READY);
    await page.touchscreen.tap(195, 120);
  } finally {
    // Finish the jacket while the progress sheet is on its way out.
    release();
  }
  await expect(page.locator("[data-arrival-sheet]")).toHaveCount(0, READY);
  expect((await seen(page)).firstTitle).toBeNull();
  const titles = page.getByRole("heading", { level: 3 });
  await expect(titles.first()).toHaveText("Arriving book 1", READY);
  await expect(titles.nth(1)).toHaveText(SAMPLE_BOOK_TITLE);
  await expect(page.locator("[data-arrival-tile]")).toHaveCount(0, READY);
  await expect(titles.first()).toHaveText("Arriving book 1");
  expect((await seen(page)).looks).not.toContain("shader");
});

test("the original EPUB remains readable if its archive worker cannot load", async ({ page }) => {
  let blocked = false;
  await page.route(/epub-unzip\.worker\.ts/, (route) => {
    blocked = true;
    return route.abort();
  });
  await page.goto("/");
  await chooseFiles(page, SAMPLE_EPUB_PATH);
  const sheet = await waitForArrival(page);
  expect(blocked).toBe(true);
  await sheet.getByRole("button", { name: "Read now" }).tap();
  await waitForReaderReady(page);
});

test("one sheet holds the book until dismissal, keeping the existing shelf still", async ({
  page,
  localBook,
}) => {
  void localBook;
  await watchArrivals(page);
  await page.reload();
  const existing = page.locator("ul.grid > li").first();
  await expect(existing).toBeVisible(READY);
  const oldPosition = await existing.boundingBox();
  const oldItem = await existing.elementHandle();
  const title = "Photography and Typography";
  await chooseFiles(page, books([title]));
  const sheet = page.locator("[data-arrival-sheet]");
  await expect(sheet.getByRole("button", { name: "Read now" })).toBeEnabled(READY);
  // Focus is in the sheet once it has come up; Escape closes it.
  const dialog = await waitForSheet(page, "In your library", READY);
  await waitForSheetToRest(dialog);
  await expect(dialog).toBeFocused();
  const miniature = sheet.locator("canvas[data-painted]");
  await expect(miniature).toBeVisible(READY);
  const bounds = await miniature.boundingBox();
  expect(bounds!.width).toBeGreaterThan(150);
  expect(bounds!.x + bounds!.width / 2).toBeCloseTo(195, 0);
  await expect(page.locator("ul.grid > li")).toHaveCount(1);
  expect(await oldItem!.boundingBox()).toEqual(oldPosition);
  expect((await seen(page)).places).toBe(0);
  const heading = sheet.getByRole("heading", { name: title });
  // EB Garamond has long descenders. Even the last line needs room for g and y.
  const leading = await heading.evaluate((el) => {
    const style = getComputedStyle(el);
    return parseFloat(style.lineHeight) / parseFloat(style.fontSize);
  });
  expect(leading).toBeGreaterThan(1.3);

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0, READY);
  await expect(page.locator("ul.grid > li")).toHaveCount(2, READY);
  await expect(existing.getByRole("heading")).toHaveText(title, READY);
  await expect(page.locator("ul.grid [data-arrival-look]")).toHaveCount(0, READY);
  await expect(existing.locator("img").first()).toBeInViewport({ ratio: 1 });
  expect(await oldItem!.isVisible()).toBe(true);
});

test("a coverless book has a still binding on a small phone with reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const title = "A book with an unusually long title that wraps over several lines";
  await chooseFiles(page, [epubVariant({ name: "cloth", title, author: "Author", cover: null })]);
  const sheet = await waitForArrival(page);
  const miniature = sheet.locator("canvas[data-painted]");
  await expect(miniature).toBeVisible(READY);
  await expect(sheet.getByRole("button", { name: "Read now" })).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByRole("heading", { name: title })).toBeVisible();
  // The vermilion dot beside Reader’s pilcrow is visible only on the closed
  // jacket. Reduced motion must show it immediately, even during the hold.
  const red = await miniature.evaluate((canvas: HTMLCanvasElement) => {
    const [r, g, b] = canvas
      .getContext("2d")!
      .getImageData(canvas.width * 0.639, canvas.height * 0.553, 1, 1).data;
    return r! - Math.max(g!, b!);
  });
  expect(red).toBeGreaterThan(100);
  await sheet.getByRole("button", { name: `Open ${title}` }).tap();
  await expect(page.locator("[data-arrival-flight]")).toHaveCount(0);
  await waitForReaderReady(page);
});

test("rotating before the sheet loads releases the first book to the wide Library", async ({
  page,
}) => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/ArrivalSheet.tsx*", async (route) => {
    await blocked;
    await route.continue();
  });
  await page.goto("/");
  try {
    await chooseFiles(page, books(["Arriving book 1"]));
    await expect.poll(async () => (await stored(page)).books, READY).toBe(1);
    await expect(
      page.locator("[data-arrival-sheet], [data-lift-preview], [data-arrival-tile]"),
    ).toHaveCount(0);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.getByRole("heading", { level: 3, name: "Arriving book 1" })).toBeVisible(
      READY,
    );
  } finally {
    release();
  }
});

test("rotating during dismissal does not leave the import open as a wide notice", async ({
  page,
}) => {
  await page.goto("/");
  await chooseFiles(page, books(["Arriving book 1"]));
  const sheet = await waitForArrival(page);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(sheet).toHaveCount(0);
  await expect(page.locator("[data-arrival-notice]")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Arriving book 1", level: 3 })).toBeVisible();
});

test("the same book again shows the copy you have in the sheet", async ({ page, localBook }) => {
  await watchArrivals(page);
  await page.reload();

  await chooseFiles(page, SAMPLE_EPUB_PATH);

  const sheet = page.locator('[data-arrival-sheet="duplicate"]');
  await expect(sheet).toBeVisible(READY);
  // The sheet answers; the grid holds no place for a book that is not coming.
  await expect(page.locator("[data-arrival-tile]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Book already added" })).toHaveCount(0);
  await waitForSheetToRest(await waitForSheet(page, "Already in your library", READY));
  await sheet.getByRole("button", { name: "Read now" }).click();
  await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
  await waitForReaderReady(page);
});

/** What the database holds of books and their files. */
function stored(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/lib/db.ts";
    const { db } = await import(path);
    return {
      books: await db.books.count(),
      files: await db.files.count(),
      uploads: await db.fileUploadOperations.count(),
    };
  });
}

test("a file that is no book says why in the sheet, and another file arrives", async ({ page }) => {
  await watchArrivals(page);
  await page.goto("/");

  await chooseFiles(page, [
    {
      name: "Paper.epub",
      mimeType: "application/epub+zip",
      buffer: Buffer.from("%PDF-1.7\n1 0 obj"),
    },
  ]);

  const sheet = page.locator('[data-arrival-sheet="failed"]');
  const dialog = await waitForSheet(page, "Couldn’t add this book", READY);
  await expect(sheet.getByText("Not an EPUB", { exact: true })).toBeVisible();
  await expect(sheet.locator("[data-arrival-detail]")).toHaveText(
    "It’s a PDF renamed to .epub. Reader opens EPUB books only. Add an EPUB copy instead.",
  );
  // The same file cannot work again: the sheet offers another instead.
  await expect(sheet.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(await stored(page)).toEqual({ books: 0, files: 0, uploads: 0 });

  await waitForSheetToRest(dialog);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    sheet.getByRole("button", { name: "Choose another file" }).click(),
  ]);
  await chooser.setFiles(books(["Arriving book 1"]));
  await expect(
    page.locator("[data-arrival-sheet]").getByRole("heading", { name: "Arriving book 1" }),
  ).toBeVisible(READY);
  await expect(
    page.locator("[data-arrival-sheet]").getByRole("button", {
      name: "Read now",
    }),
  ).toBeEnabled(READY);
  // The file you moved on from holds no place.
  await expect(page.locator('[data-arrival-tile="failed"]')).toHaveCount(0);
});

test("a batch says how it went, and why a file was not added", async ({ page }) => {
  const [first, second] = books(["Arriving book 1", "Arriving book 2"]);
  // Cut off mid-download.
  const cut = {
    name: "cut.epub",
    mimeType: "application/epub+zip",
    buffer: first!.buffer.subarray(0, first!.buffer.length / 2),
  };
  await watchArrivals(page);
  await page.goto("/");

  await chooseFiles(page, [first!, cut, second!]);

  await expect(page.getByText("2 added, 1 couldn’t be added.", { exact: true })).toBeVisible(READY);
  // Its place stays and says why; the same file cannot work again.
  const failed = page.locator('[data-arrival-tile="failed"]');
  await expect(failed).toContainText("File is damaged");
  await expect(failed.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(await stored(page)).toMatchObject({ books: 2 });

  await page.getByRole("button", { name: "See why", exact: true }).click();
  const why = await waitForSheet(page, "1 file wasn’t added");
  await expect(why.locator("[data-import-outcome]")).toHaveText([
    /^cut\.epubFile is damaged.*Download it again, then add the new copy\.$/,
  ]);
});

test("with reduced motion an arriving cover never moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const titles = ["Arriving book 1", "Arriving book 2"];
  await watchArrivals(page);
  await page.goto("/");

  await chooseFiles(page, books(titles));

  await expect(page.getByText("Added 2 books.", { exact: true })).toBeVisible(READY);
  expect(await shelfTitles(page)).toEqual(titles);
  const { looks, canvas } = await seen(page);
  expect(canvas).toBe(false);
  expect(looks).toContain("still");
  expect(looks.every((look) => look === "still" || look === "type")).toBe(true);
});

/**
 * Presses Tab until `target` has focus, a few times at most, and marks the
 * element that had focus before it with `data-before-target`.
 */
async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < 12; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.evaluate(() => {
      for (const marked of document.querySelectorAll("[data-before-target]"))
        marked.removeAttribute("data-before-target");
      document.activeElement?.setAttribute("data-before-target", "");
    });
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

/** Whether focus is in the arrival notice. */
function focusInNotice(page: Page) {
  return page.evaluate(() => document.activeElement?.closest("[data-arrival-notice]") !== null);
}

test.describe("on a wide window", () => {
  test.use({
    viewport: { width: 1280, height: 720 },
    isMobile: false,
    hasTouch: false,
  });

  test("one book lands in its place, and a notice offers Read now without taking focus", async ({
    page,
    localBook,
  }) => {
    void localBook;
    await watchArrivals(page);
    await page.reload();

    await chooseFiles(page, books(["Arriving book 1"]));

    const notice = page.locator("[data-arrival-notice]");
    await expect(notice).toBeVisible(READY);
    const read = notice.getByRole("button", { name: "Read now" });
    await expect(read).toBeEnabled(READY);
    await expect(page.getByRole("region", { name: "In your library", exact: true })).toBeVisible();
    await expect(notice.locator("[data-arrival-title]")).toHaveText("Arriving book 1");
    // A screen reader hears what arrived.
    await expect(notice.getByRole("status")).toHaveText("Arriving book 1 is in your library.");
    // No sheet, dialog or toast. The book drew its arrival in its own
    // place, which nothing held empty.
    expect(await seen(page)).toMatchObject({ sheet: false, places: 1 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Added 1 book.", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 3 }).first()).toHaveText(
      "Arriving book 1",
      READY,
    );
    // The notice takes no focus, and the keyboard reaches Read now from
    // Add books in a few presses.
    expect(await focusInNotice(page)).toBe(false);
    await tabTo(page, read);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/reader\//);
    await waitForReaderReady(page);
  });

  test("the notice stays until it is used, and Escape closes it and puts focus back", async ({
    page,
    localBook,
  }) => {
    void localBook;
    await page.reload();
    // The cover's decode waits a moment, so the book is still arriving
    // when you leave the Library.
    await page.evaluate(() => {
      const make = window.createImageBitmap.bind(window);
      window.createImageBitmap = ((...args: Parameters<typeof make>) =>
        new Promise((resolve) => setTimeout(resolve, 1500)).then(() =>
          make(...args),
        )) as typeof make;
    });
    await chooseFiles(page, books(["Arriving book 1"]));
    const arriving = page.locator("[data-arrival-notice]");
    await expect(arriving).toBeVisible(READY);
    await expect(arriving.getByRole("button", { name: "Read now" })).toBeDisabled();

    // Away from the Library while it arrives, and back once the import's
    // record has gone: the notice says the book is in your library.
    await page.getByRole("link", { name: "Highlights", exact: true }).click();
    await expect(arriving).toHaveCount(0);
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const path = "/src/lib/book-arrivals.ts";
            return (await import(path)).appArrivals.getSnapshot().length;
          }),
        { timeout: 20_000 },
      )
      .toBe(0);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    const notice = await waitForArrival(page, READY);
    await expect(notice.locator("[data-arrival-title]")).toHaveText("Arriving book 1");

    await page.getByRole("button", { name: "Add books", exact: true }).focus();
    await tabTo(page, notice.getByRole("button", { name: "Read now" }));
    await page.keyboard.press("Escape");

    await expect(page.locator("[data-arrival-notice]")).toHaveCount(0);
    await expect(page.locator("[data-before-target]")).toBeFocused();
    await expect(page.getByRole("heading", { level: 3, name: "Arriving book 1" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: SAMPLE_BOOK_TITLE })).toBeVisible();
  });

  test("the same book again offers the copy you have", async ({ page, localBook }) => {
    await watchArrivals(page);
    await page.reload();

    await chooseFiles(page, SAMPLE_EPUB_PATH);

    const notice = page.getByRole("region", {
      name: "Already in your library",
      exact: true,
    });
    await expect(notice).toBeVisible(READY);
    await expect(notice.locator("[data-arrival-title]")).toHaveText(SAMPLE_BOOK_TITLE);
    await expect(notice.getByRole("status")).toHaveText(/is already in your library\.$/);
    // The grid holds no place for a book that is not coming.
    await expect(page.locator("[data-arrival-tile]")).toHaveCount(0);
    await notice.getByRole("button", { name: "Read now" }).click();
    await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
    await waitForReaderReady(page);
  });

  test("a file that is no book says why, and Choose another file adds the next", async ({
    page,
  }) => {
    await page.goto("/");

    await chooseFiles(page, [
      {
        name: "Paper.epub",
        mimeType: "application/epub+zip",
        buffer: Buffer.from("%PDF-1.7\n1 0 obj"),
      },
    ]);

    const notice = page.getByRole("region", {
      name: "Couldn’t add this book",
      exact: true,
    });
    await expect(notice.getByText("Not an EPUB", { exact: true })).toBeVisible(READY);
    await expect(notice.locator("[data-arrival-detail]")).toHaveText(
      "It’s a PDF renamed to .epub. Reader opens EPUB books only. Add an EPUB copy instead.",
    );
    await expect(notice.getByRole("status")).toHaveText(
      "Couldn’t add Paper. It’s a PDF renamed to .epub. Reader opens EPUB books only. Add an EPUB copy instead.",
    );
    // The same file cannot work again: the notice offers another instead.
    await expect(notice.getByRole("button", { name: "Try again" })).toHaveCount(0);
    expect(await stored(page)).toEqual({ books: 0, files: 0, uploads: 0 });

    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      notice.getByRole("button", { name: "Choose another file" }).click(),
    ]);
    await chooser.setFiles(books(["Arriving book 1"]));
    const next = await waitForArrival(page, READY);
    await expect(next.locator("[data-arrival-title]")).toHaveText("Arriving book 1");
    // The file you moved on from holds no place.
    await expect(page.locator('[data-arrival-tile="failed"]')).toHaveCount(0);
  });

  test("an unexpected failure offers Copy details, and Try again adds the book", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    // The next write of a book's files fails in a way the app does not know.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name !== "bookFiles") return put.apply(this, args);
        IDBObjectStore.prototype.put = put;
        throw new TypeError("The write broke");
      };
    });

    await chooseFiles(page, SAMPLE_EPUB_PATH);

    const notice = page.locator('[data-arrival-notice="failed"]');
    await expect(notice).toBeVisible(READY);
    await expect(notice.locator("[data-arrival-detail]")).toHaveText(
      "Try again, or copy the details to report it.",
    );
    await notice.getByRole("button", { name: "Copy details" }).click();
    await expect(notice.getByRole("button", { name: "Details copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      "File: sample.epub",
    );

    await notice.getByRole("button", { name: "Try again" }).click();
    await waitForArrival(page, READY);
    expect(await stored(page)).toMatchObject({ books: 1 });
  });

  test("keyboard Try again keeps focus inside the notice, and Choose another file returns it", async ({
    page,
    localBook,
  }) => {
    void localBook;
    await page.reload();

    // 1. Choose another file from the keyboard returns focus to where it came from.
    await chooseFiles(page, [
      {
        name: "Paper.epub",
        mimeType: "application/epub+zip",
        buffer: Buffer.from("%PDF-1.7\n1 0 obj"),
      },
    ]);
    const badNotice = page.locator('[data-arrival-notice="failed"]');
    await expect(badNotice).toBeVisible(READY);
    const addBooks = page.getByRole("button", {
      name: "Add books",
      exact: true,
    });
    await addBooks.focus();
    await tabTo(page, badNotice.getByRole("button", { name: "Choose another file" }));
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.keyboard.press("Enter"),
    ]);
    await expect(badNotice).toHaveCount(0);
    await expect(page.locator("[data-before-target]")).toBeFocused();
    await chooser.setFiles([]);

    // 2. Try again from the keyboard moves focus to Close instead of dropping to body.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name !== "bookFiles") return put.apply(this, args);
        IDBObjectStore.prototype.put = put;
        throw new TypeError("Transient failure");
      };
    });
    await chooseFiles(page, books(["Retry focus book"]));
    const retryNotice = page.locator('[data-arrival-notice="failed"]');
    await expect(retryNotice).toBeVisible(READY);
    await addBooks.focus();
    await tabTo(page, retryNotice.getByRole("button", { name: "Try again" }));
    await page.keyboard.press("Enter");
    await expect(
      page.locator("[data-arrival-notice]").getByRole("button", {
        name: "Close",
        exact: true,
      }),
    ).toBeFocused();
    await waitForArrival(page, READY);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-arrival-notice]")).toHaveCount(0);
    await expect(page.locator("[data-before-target]")).toBeFocused();
  });
});
