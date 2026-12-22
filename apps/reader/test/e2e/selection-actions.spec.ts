import type { Page } from "@playwright/test";
import {
  expect,
  nextSpread,
  openLocalBook,
  selectPassage,
  waitForReaderReady,
  test as base,
} from "./helpers/fixtures";

// WebKit keeps no Blob in IndexedDB for a context without a profile, and the
// Reader keeps its books there. Each test gets a new profile instead.
const test = base.extend({
  context: async (
    {
      playwright,
      browserName,
      viewport,
      hasTouch,
      isMobile,
      userAgent,
      deviceScaleFactor,
      baseURL,
    },
    use,
    testInfo,
  ) => {
    const context = await playwright[browserName].launchPersistentContext(
      testInfo.outputPath("profile"),
      {
        viewport,
        hasTouch,
        isMobile,
        userAgent,
        deviceScaleFactor,
        baseURL,
        serviceWorkers: "block",
      },
    );
    await use(context);
    await context.close();
  },
});

// A phone. playwright.config.ts runs this file in Chromium and, as an
// iPhone, in WebKit.
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

/** Text as the Reader stores and copies it: one space between words. */
const words = (text: string) => text.replace(/\s+/g, " ").trim();

function savedHighlightTexts(page: Page, bookId: string) {
  return page.evaluate(async (bookId) => {
    const path = "/src/lib/db.ts";
    const highlights: { selectedText: string }[] = await (
      await import(path)
    ).getBookHighlights(bookId);
    return highlights.map((highlight) => highlight.selectedText);
  }, bookId);
}

/** Keeps what Copy writes. Playwright's WebKit cannot read the clipboard. */
async function recordCopies(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const copies: string[] = [];
    Object.assign(window, { copies });
    navigator.clipboard.writeText = async (text: string) => {
      copies.push(text);
    };
  });
  return () =>
    page.evaluate(() => (window as unknown as { copies: string[] }).copies);
}

// The Reader reads a selection a moment after the finger lifts. A selection
// changed after that, by a handle or a key, must still be the one a tool
// acts on when it is tapped straight away: the selection as the finger
// lands, even if the tap then changes it.
test("Copy, Note and Highlight act on the selection as it is when tapped", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 8; turn++) await nextSpread(page);
  const copies = await recordCopies(page);
  const yellow = page.getByRole("button", { name: "Highlight with yellow" });

  await selectPassage(page, { index: 0, length: 20 });
  await expect(yellow).toBeVisible();
  let final = await selectPassage(page, {
    index: 1,
    length: 32,
    release: false,
  });
  await page.getByRole("button", { name: "Copy text", exact: true }).tap();
  await expect.poll(copies).toEqual([words(final)]);

  final = await selectPassage(page, { index: 2, length: 28, release: false });
  await page.getByRole("button", { name: "Add note" }).tap();
  const input = page.getByRole("textbox", { name: "Write a note" });
  await expect(input).toBeFocused();
  await expect(
    page.getByTestId("note-quote").locator("span").first(),
  ).toHaveText(words(final));
  await input.press("Escape");
  await expect(page.locator("[data-note-composer]")).toHaveCount(0);

  await selectPassage(page, { index: 0, length: 20 });
  await expect(yellow).toBeVisible();
  final = await selectPassage(page, { index: 3, length: 24, release: false });
  // A tap's default actions can clear the selection before its click, as
  // WebKit on iOS does for a press that does not cancel pointerdown.
  await page.evaluate(() =>
    document.addEventListener(
      "pointerup",
      () => getSelection()!.removeAllRanges(),
      { capture: true, once: true },
    ),
  );
  await yellow.tap();
  await expect
    .poll(() => savedHighlightTexts(page, localBook.id))
    .toEqual([words(final)]);
});

test("continuing a selection over a page break after rotation keeps the latest lines", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  const lines = page.locator(
    '[data-reader-spread-layer="current"] p[data-reader-block-id] > span',
  );
  const last = await lines.last().innerText();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(lines.last()).not.toHaveText(last);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(lines.last()).toHaveText(last);
  await waitForReaderReady(page);

  await lines.last().evaluate((line) => {
    const range = document.createRange();
    range.selectNodeContents(line);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.evaluate(() =>
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })),
  );
  const tab = page.getByRole("button", {
    name: /^Continue selection onto page/,
  });
  await expect(tab).toBeVisible();
  const beyond = (await tab.getAttribute("aria-label"))!.match(/“(.+)”$/)![1]!;

  // Move the first handle and activate the tab before the preview refreshes.
  const selected = await lines.evaluateAll((lines) => {
    const selection = getSelection()!;
    selection.getRangeAt(0).setStartBefore(lines.at(-4)!);
    const text = selection.toString();
    document
      .querySelector<HTMLButtonElement>("[data-reader-spill-tab]")!
      .click();
    return text;
  });
  await page.getByRole("button", { name: "Highlight with yellow" }).tap();
  await expect
    .poll(async () =>
      (await savedHighlightTexts(page, localBook.id)).map(words),
    )
    .toEqual([words(selected + " " + beyond)]);
});
