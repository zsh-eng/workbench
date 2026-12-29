import type { Page } from "@playwright/test";
import {
  currentPages,
  expect,
  nextSpread,
  openLocalBook,
  openReaderTool,
  selectPassage,
  test,
  turnPastCover,
  waitForReaderReady,
  waitForSheet,
  waitForSheetToRest,
} from "./helpers/fixtures";

const CURRENT_SPREAD = '[data-reader-spread-layer="current"]';

/** Command-F on a Mac. The Desktop Chrome profile reports Windows. */
const FIND_SHORTCUT = "Control+f";

function searchField(page: Page) {
  return page.getByRole("searchbox", { name: "Search this book" });
}

function results(page: Page) {
  return page.locator("[data-search-result]");
}

async function search(page: Page, query: string) {
  await searchField(page).fill(query);
  await expect(page.locator("[data-search-status]")).toHaveAttribute("data-search-status", "done");
}

/** The text of the marked matches on the current spread, spaces removed. */
function marks(page: Page, name: "reader-search" | "reader-search-active") {
  return page.evaluate(
    ({ name, selector }) => {
      const spread = document.querySelector(selector)!;
      return [...(CSS.highlights.get(name) ?? [])]
        .filter((range) => spread.contains((range as Range).commonAncestorContainer))
        .map((range) => range.toString().replace(/\s+/g, ""));
    },
    { name, selector: CURRENT_SPREAD },
  );
}

function shownChapters(page: Page) {
  return page
    .locator(`${CURRENT_SPREAD} [data-reader-chapter-index]`)
    .evaluateAll((pages) =>
      pages.map((element) => Number(element.getAttribute("data-reader-chapter-index"))),
    );
}

function checkpoint(page: Page, bookId: string) {
  return page.evaluate(async (bookId) => {
    const { syncV2Db: db } = await import("/src/lib/sync-v2/db.ts");
    const row = await db.table("readingCheckpoints").first("bookId", bookId);
    return row ? { spine: row.currentSpineIndex, progress: row.scrollProgress } : null;
  }, bookId);
}

function historyKinds(page: Page, bookId: string) {
  return page.evaluate(
    (id) =>
      (
        JSON.parse(localStorage.getItem("reader-jump-history-v1") ?? "[]").find(
          (record: { bookId: string }) => record.bookId === id,
        )?.history.entries ?? []
      ).map((entry: { kind: string }) => entry.kind),
    bookId,
  );
}

test("search previews a result without replacing the reading position", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  await nextSpread(page);
  const start = await currentPages(page);
  await expect.poll(() => checkpoint(page, localBook.id)).not.toBeNull();
  const saved = await checkpoint(page, localBook.id);

  await page.keyboard.press(FIND_SHORTCUT);
  await expect(searchField(page)).toBeFocused();

  // A newer query replaces the one still running, and clearing stops it.
  await searchField(page).fill("Dinah");
  await search(page, "Alice");
  await expect(results(page).first()).toBeVisible();
  for (const match of await results(page).locator("strong").allTextContents())
    expect(match.toLowerCase()).toBe("alice");
  await searchField(page).fill("");
  await expect(results(page)).toHaveCount(0);
  await expect(page.locator("[data-search-status]")).toHaveCount(0);

  // Inline italics and a typed apostrophe for a curly one.
  await search(page, "rabbit actually TOOK a watch");
  await expect(results(page)).toHaveCount(1);
  await search(page, "miles I've fallen");
  await expect(results(page)).toHaveCount(1);
  await expect(results(page).first()).toContainText("miles I’ve fallen");
  expect(await currentPages(page)).toEqual(start);
  expect(await checkpoint(page, localBook.id)).toEqual(saved);

  await results(page).first().click();
  await expect.poll(() => marks(page, "reader-search-active")).toEqual(["milesI’vefallen"]);
  await waitForReaderReady(page);
  await expect.poll(() => historyKinds(page, localBook.id)).toContain("search");
  expect(await checkpoint(page, localBook.id)).toEqual(saved);

  // Opening a result closes the tools, which can cover the match.
  await expect(searchField(page)).toHaveCount(0);
  await page.keyboard.press(FIND_SHORTCUT);
  await expect(searchField(page)).toBeFocused();
  await search(page, "rabbit actually TOOK a watch");
  await results(page).first().click();
  await expect
    .poll(() => marks(page, "reader-search-active"))
    .toEqual(["Rabbitactuallytookawatch"]);
  // The match starts in roman type and ends in italics.
  const styles = await page.evaluate(() =>
    [...(CSS.highlights.get("reader-search-active") ?? [])].flatMap((range) => [
      getComputedStyle((range as Range).startContainer.parentElement!).fontStyle,
      getComputedStyle((range as Range).endContainer.parentElement!).fontStyle,
    ]),
  );
  expect(styles).toEqual(["normal", "italic"]);
});

test("reopening after Find and a layout change restores the reading position", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  await nextSpread(page);
  const start = await currentPages(page);
  await expect.poll(() => checkpoint(page, localBook.id)).not.toBeNull();
  const saved = await checkpoint(page, localBook.id);
  await page.keyboard.press(FIND_SHORTCUT);
  await search(page, "Dinah");
  await results(page).nth(6).click();
  await expect(page.getByTestId("search-stepper")).toContainText("7 of");
  await waitForReaderReady(page);
  await expect.poll(() => currentPages(page)).not.toEqual(start);
  const original = page.viewportSize()!;
  await page.setViewportSize({ width: 540, height: 850 });
  await expect.poll(() => currentPages(page).then((pages) => pages.length)).toBe(1);
  await waitForReaderReady(page);
  await page.goto("about:blank");
  await page.setViewportSize(original);
  await openLocalBook(page, localBook.id);
  await expect.poll(() => currentPages(page)).toEqual(start);
  expect(await checkpoint(page, localBook.id)).toEqual(saved);
});

test("results follow each keystroke without the list going blank", async ({ page, localBook }) => {
  await openLocalBook(page, localBook.id);
  await page.keyboard.press(FIND_SHORTCUT);
  await search(page, "Din");
  await expect(results(page).first()).toBeVisible();

  // Count each time the list empties while the rest of the word is typed.
  await page.evaluate(() => {
    const panel = document.querySelector("[data-reader-search-panel]")!;
    const counts = { emptied: 0 };
    Object.assign(window, { searchListCounts: counts });
    new MutationObserver(() => {
      if (!panel.querySelector("[data-search-result]")) counts.emptied++;
    }).observe(panel, { childList: true, subtree: true });
  });
  await searchField(page).pressSequentially("ah", { delay: 40 });
  await expect(page.locator("[data-search-status]")).toHaveAttribute("data-search-status", "done");
  for (const match of await results(page).locator("strong").allTextContents())
    expect(match.toLowerCase()).toBe("dinah");
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { searchListCounts: { emptied: number } }).searchListCounts.emptied,
    ),
  ).toBe(0);
});

test("next and previous step across chapters", async ({ page, localBook }) => {
  await openLocalBook(page, localBook.id);
  await page.keyboard.press(FIND_SHORTCUT);
  await search(page, "Dinah");
  const sections = page.locator("[data-reader-search-panel] section");
  const firstChapter = sections.first().locator("[data-search-result]");
  const last = (await firstChapter.count()) - 1;
  await firstChapter.nth(last).click();
  await waitForReaderReady(page);
  await expect.poll(() => marks(page, "reader-search-active")).toEqual(["Dinah"]);
  const before = await shownChapters(page);

  // Enter in the field steps forward, into the next chapter.
  await page.keyboard.press(FIND_SHORTCUT);
  await expect(searchField(page)).toHaveValue("Dinah");
  await searchField(page).press("Enter");
  await expect(searchField(page)).toHaveCount(0);
  await expect
    .poll(async () => Math.max(...(await shownChapters(page))))
    .toBeGreaterThan(Math.max(...before));
  await expect.poll(() => marks(page, "reader-search-active")).toEqual(["Dinah"]);
  const stepper = page.getByTestId("search-stepper");
  await expect(stepper).toContainText(`${last + 2} of`);

  // The header steps back, and Command-Shift-G steps forward again.
  await stepper.getByRole("button", { name: "Previous result" }).click();
  await expect.poll(() => shownChapters(page)).toEqual(before);
  await expect.poll(() => marks(page, "reader-search-active")).toEqual(["Dinah"]);
  await expect(stepper).toContainText(`${last + 1} of`);
  await page.keyboard.press("Control+g");
  await expect(stepper).toContainText(`${last + 2} of`);
});

test("a step from the page starts where the reader is", async ({ page, localBook }) => {
  await openLocalBook(page, localBook.id);
  for (let spread = 0; spread < 4; spread++) await nextSpread(page);
  const start = await currentPages(page);
  const chapter = await shownChapters(page);

  // Enter straight after typing, before the matches are on pages.
  await page.keyboard.press(FIND_SHORTCUT);
  await searchField(page).fill("the");
  await searchField(page).press("Enter");
  await expect(page.getByTestId("search-stepper")).toBeVisible();
  await waitForReaderReady(page);
  // The chapter's earlier matches are behind the reader.
  expect(await shownChapters(page)).toEqual(chapter);
  expect(await currentPages(page)).toEqual(start);
  await expect
    .poll(async () => (await marks(page, "reader-search-active")).map((m) => m.toLowerCase()))
    .toEqual(["the"]);
});

test("a step as the book opens starts where the reader is", async ({ page, localBook }) => {
  await openLocalBook(page, localBook.id);
  for (let spread = 0; spread < 4; spread++) await nextSpread(page);
  const start = await currentPages(page);
  // Book page numbers count the chapters laid out so far, so they settle
  // once the earlier chapters are. On a busy machine that takes a while.
  const settled = { timeout: 15_000 };
  await page.reload();
  await waitForReaderReady(page);
  await expect.poll(() => currentPages(page), settled).toEqual(start);

  // The Reader's `?search=` steps as soon as the page shows, before then.
  await page.goto(`/reader/${localBook.id}?search=the`);
  await expect(page.getByTestId("search-stepper")).toBeVisible();
  await waitForReaderReady(page);
  await expect.poll(() => currentPages(page), settled).toEqual(start);
});

test("a result opens the right page after the type changes", async ({ page, localBook }) => {
  await openLocalBook(page, localBook.id);
  await page.keyboard.press(FIND_SHORTCUT);
  await search(page, "Dinah");
  const result = results(page).nth(7);
  const pageNumber = () => result.locator("[aria-label^='Page']").textContent();
  await expect.poll(pageNumber).not.toBe("");
  const before = await pageNumber();

  await page.getByRole("button", { name: "Reading appearance" }).click();
  await page.getByRole("button", { name: "Increase font size" }).click();
  await page.getByRole("button", { name: "Increase font size" }).click();
  await page.getByRole("button", { name: "Search book" }).click();
  await expect.poll(pageNumber).not.toBe(before);

  await result.click();
  await waitForReaderReady(page);
  // The page number follows the new layout to the page that opened.
  await expect
    .poll(async () => (await currentPages(page)).includes((await pageNumber())!))
    .toBe(true);
  await expect.poll(() => marks(page, "reader-search-active")).toEqual(["Dinah"]);
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("the wider search takes the phone Find query and respects case", async ({
    page,
    localBook,
  }) => {
    await openLocalBook(page, localBook.id);
    await page.keyboard.press(FIND_SHORTCUT);
    await search(page, "Dinah");
    await page.getByRole("button", { name: "Match case" }).tap();
    await page.keyboard.press("Control+Shift+f");
    await expect(page.getByRole("searchbox", { name: "Search library" })).toHaveValue("Dinah");
    await expect(
      page.locator(".library-field").getByRole("button", { name: "Match case" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".match-excerpt mark").first()).toHaveText("Dinah");
  });

  test("search opens from Reader tools and steps from the page", async ({ page, localBook }) => {
    await openLocalBook(page, localBook.id);
    await turnPastCover(page);
    // The spread may paint one frame before it accepts touch input.
    await expect(page.locator("[data-reader-ready]")).toBeVisible();
    await page.touchscreen.tap(195, 350);
    const sheet = await openReaderTool(page, /Search book/, "Search book");
    await expect(searchField(page)).toBeFocused();
    await search(page, "Dinah");
    // The sheet grows to fit the results.
    await waitForSheetToRest(sheet);

    await results(page).nth(6).tap();
    const stepper = page.getByTestId("search-stepper");
    await expect(stepper).toContainText("7 of");
    await expect(searchField(page)).toHaveCount(0);
    // The chrome stays, and its footer holds the way back.
    const back = page.getByRole("button", { name: "Back to library" });
    await expect(back).toBeInViewport();
    await waitForReaderReady(page);
    await expect.poll(() => marks(page, "reader-search-active")).toEqual(["Dinah"]);

    // Stepping from the page brings the chrome back.
    await page.touchscreen.tap(195, 350);
    await expect(back).not.toBeInViewport();
    await stepper.getByRole("button", { name: "Next result" }).tap();
    await expect(stepper).toContainText("8 of");
    await expect(back).toBeInViewport();
    await expect.poll(() => marks(page, "reader-search-active")).toEqual(["Dinah"]);

    // Keep the arrow under the same fingertip across a digit boundary.
    const next = stepper.getByRole("button", { name: "Next result" });
    await next.tap();
    await expect(stepper).toContainText("9 of");
    const before = (await next.boundingBox())!;
    await next.tap();
    await expect(stepper).toContainText("10 of");
    expect((await next.boundingBox())!.x).toBeCloseTo(before.x, 0);
    // The count brings the results back, with this book's query.
    await stepper.getByRole("button", { name: /Show all results/ }).tap();
    await waitForSheet(page, "Search book");
    await expect(searchField(page)).toHaveValue("Dinah");
    await expect(results(page).nth(9)).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Escape");
    await expect(searchField(page)).toHaveCount(0);

    await stepper.getByRole("button", { name: "Close search" }).tap();
    await expect(stepper).toHaveCount(0);
    await expect.poll(() => marks(page, "reader-search")).toEqual([]);

    await page.reload();
    await waitForReaderReady(page);
    await page.touchscreen.tap(195, 350);
    await page.getByRole("button", { name: "Open reader tools", exact: true }).tap();
    const reopened = await waitForSheet(page, "Reader tools");
    await reopened.getByRole("button", { name: /Search book/ }).tap();
    await expect(searchField(page)).toHaveValue("Dinah");
    await expect(results(page).first()).toBeVisible();
  });
});

test("Find combines scope and case, and pins the visible boundary while stepping", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  for (let i = 0; i < 5; i++) await nextSpread(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.mouse.move(200, 10);
  await button("Find in book").click();
  await expect(searchField(page)).toBeFocused();
  await searchField(page).fill("A");
  await expect(results(page)).toHaveCount(0);
  await searchField(page).press("Enter");
  await expect(results(page).first()).toBeVisible();
  await search(page, '"alice"');
  await expect(results(page).first()).toBeVisible();
  await button("Match case").click();
  await expect(results(page)).toHaveCount(0);
  await search(page, '"Alice"');
  await expect(results(page).first()).toBeVisible();
  await button("This chapter").click();
  await expect(button("This chapter")).toHaveAttribute("aria-pressed", "true");
  const status = page.locator("[data-search-status]");
  await expect(status).toHaveAttribute("data-search-status", "done");
  const chapterCount = parseInt((await status.innerText()).replaceAll(",", ""));
  await button("Avoid spoilers").click();
  await expect(status).toHaveAttribute("data-search-status", "done");
  const pinned = await status.innerText();
  expect(parseInt(pinned)).toBeGreaterThan(0);
  expect(parseInt(pinned)).toBeLessThan(chapterCount);
  const last = await results(page)
    .last()
    .locator("strong")
    .evaluate((el) => el.parentElement!.textContent!);
  await results(page).first().click();
  await waitForReaderReady(page);
  await page.keyboard.press(FIND_SHORTCUT);
  await expect(status).toHaveText(pinned);
  await expect(results(page).last()).toContainText(last);
  await search(page, "Queen of Hearts");
  await expect(results(page)).toHaveCount(0);
  await button("Book").click();
  await expect(status).toHaveAttribute("data-search-status", "done");
  await expect(results(page)).toHaveCount(0);
  await button("Avoid spoilers").click();
  await expect(results(page).first()).toBeVisible();
  await button("Clear search").click();
  await expect(searchField(page)).toHaveValue("");
  await expect(searchField(page)).toBeFocused();
});

test("a library match opens the exact later occurrence without saving a jump", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  await nextSpread(page);
  await expect.poll(() => checkpoint(page, localBook.id)).not.toBeNull();
  const saved = await checkpoint(page, localBook.id);
  await page.keyboard.press(FIND_SHORTCUT);
  await search(page, "Dinah");
  const request = await results(page)
    .nth(7)
    .evaluate((el) => ({
      query: "Dinah",
      caseSensitive: true,
      chapterIndex: Number(el.getAttribute("data-search-chapter")),
      start: Number(el.getAttribute("data-search-start")),
      end: Number(el.getAttribute("data-search-end")),
    }));
  const sourceFileId = await page.evaluate(async (id) => {
    const { syncV2Db: db } = await import("/src/lib/sync-v2/db.ts");
    return (await db.books.get(id))!.sourceFileId;
  }, localBook.id);
  await page.evaluate(
    (readerFind) =>
      history.replaceState({ ...history.state, usr: { readerFind, fromLibrarySearch: true } }, ""),
    { ...request, sourceFileId },
  );
  await page.reload();
  await expect(page.getByTestId("search-stepper")).toContainText("8 of");
  await waitForReaderReady(page);
  await expect.poll(() => marks(page, "reader-search-active")).toEqual(["Dinah"]);
  await page.keyboard.press(FIND_SHORTCUT);
  await expect(page.getByRole("button", { name: "Match case" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(results(page).nth(7)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1024, height: 750 });
  await waitForReaderReady(page);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  expect(await checkpoint(page, localBook.id)).toEqual(saved);
  await page.mouse.move(200, 10);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(page).not.toHaveURL(/\/reader\//);
  expect(await checkpoint(page, localBook.id)).toEqual(saved);
  expect(await historyKinds(page, localBook.id)).not.toContain("search");
});

test("Avoid spoilers hides later highlights as well as their matching text", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  for (let i = 0; i < 8; i++) await nextSpread(page);
  const pages = await currentPages(page);
  const query = await selectPassage(page, { length: 40 });
  await page.getByRole("button", { name: "Highlight with yellow" }).click();
  await expect(page.locator(CURRENT_SPREAD + " [data-highlight-id]").first()).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => currentPages(page)).not.toEqual(pages);
  await waitForReaderReady(page);

  await page.keyboard.press(FIND_SHORTCUT);
  await search(page, query);
  const annotations = page.getByRole("region", { name: "Your highlights and notes" });
  await expect(annotations).toBeVisible();
  await expect(results(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Avoid spoilers" }).click();
  await expect(annotations).toHaveCount(0);
  await expect(page.locator("[data-search-status]")).toHaveText("No matches up to your place");
  await expect(results(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Search inside all books" })).toHaveCount(0);
  await page.keyboard.press("Control+Shift+f");
  const field = page.getByRole("searchbox", { name: "Search library" });
  await expect(field).toHaveValue("");
  await expect(page.locator(".preview-quote")).toHaveCount(0);
  await field.fill(query);
  await expect(page.locator('.preview-quote[data-source="Highlight"]').first()).toBeVisible();
});

test("Read from here adopts a Library passage only on request", async ({ page, localBook }) => {
  const before = await checkpoint(page, localBook.id);
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search library" }).fill('"Dinah"');
  await page.keyboard.press("Control+Shift+f");
  await page.locator(".preview-quote").first().click();
  await expect(
    page.getByRole("dialog", { name: "Passage preview" }).locator("mark"),
  ).toBeInViewport();
  expect(await checkpoint(page, localBook.id)).toEqual(before);
  await page.getByRole("button", { name: "Open in Reader" }).click();
  const bar = page.getByTestId("search-stepper");
  await expect(bar).toBeVisible();
  await waitForReaderReady(page);
  await bar.getByRole("button", { name: "Close search" }).click();
  await page.mouse.move(200, 10);
  const adopt = page.getByRole("button", { name: "Read from here", exact: true });
  await expect(adopt).toBeVisible();
  expect(await checkpoint(page, localBook.id)).toEqual(before);
  await adopt.click();
  await expect.poll(() => checkpoint(page, localBook.id)).not.toEqual(before);
  await page.reload();
  await waitForReaderReady(page);
  await expect(page.locator(CURRENT_SPREAD)).toContainText("Dinah");
  await expect(bar).toHaveCount(0);
});

test("Find in a book hands the query to library search", async ({ page, localBook }) => {
  await openLocalBook(page, localBook.id);
  await page.keyboard.press(FIND_SHORTCUT);
  await search(page, "Dinah");
  await page.getByRole("button", { name: "Search inside all books" }).click();
  const field = page.getByRole("searchbox", { name: "Search library" });
  await expect(field).toHaveValue("Dinah");
  await page.locator(".preview-quote").first().click();
  await page.getByRole("button", { name: "Open in Reader" }).click();
  await expect(page.getByTestId("search-stepper")).toBeVisible();
  await page.keyboard.press("Control+Shift+f");
  await expect(field).toBeFocused();
  await expect(page.getByRole("button", { name: "Search titles and authors" })).toBeVisible();
});
