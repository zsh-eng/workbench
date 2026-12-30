import type { Locator, Page } from "@playwright/test";
import {
  currentPages,
  expect,
  nextSpread,
  openLocalBook,
  selectPassage,
  test,
  waitForReaderReady,
} from "./helpers/fixtures";

test("a long list renders near the view and returns to its place from a book", async ({
  page,
  localBook,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.evaluate(async (bookId) => {
    const path = "/src/lib/db.ts";
    const data = await import(path);
    const books = await data.getAllBooks();
    const book = books.find((item: { id: string }) => item.id === bookId);
    const spineItemId = book.spine[2].idref as string;
    for (let index = 0; index < 200; index++)
      await data.addHighlight({
        id: `long-${index}`,
        bookId,
        spineItemId,
        startOffset: index,
        endOffset: index + 5,
        selectedText: `Passage ${index}. ${"A line of kept words. ".repeat(4 + (index % 5) * 6)}`,
        textBefore: "",
        textAfter: "",
        color: index % 7 === 0 ? "blue" : "yellow",
        createdAt: 1720000000000 + index,
      });
  }, localBook.id);
  await page.goto("/highlights");
  await expect(page.getByText("Passage 0.", { exact: false })).toBeVisible();
  expect(await page.locator("article").count()).toBeLessThan(60);

  // The filters stay in place as the list and its counts shrink.
  const blue = page.getByRole("button", { name: "Blue highlights" });
  const left = (await blue.boundingBox())!.x;
  await blue.click();
  await expect(page.getByText("Passage 1.", { exact: false })).toHaveCount(0);
  expect((await blue.boundingBox())!.x).toBe(left);
  await blue.click();
  await expect(page.getByText("Passage 1.", { exact: false })).toBeVisible();

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.getByText("Passage 199.", { exact: false })).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text;
        },
      },
    });
  });
  const entry = page.getByRole("article").filter({ hasText: "Passage 199." }).first();
  await entry.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(entry.getByRole("status")).toHaveText("Copied");
  expect(await page.locator("body").getAttribute("data-copied")).toContain("Passage 199.");
  await expect(page).toHaveURL("/highlights");

  // Only the book button navigates, and Back returns to the same passage.
  await page.evaluate(() => window.scrollTo(0, 8000));
  const firstInView = () =>
    page.evaluate(() => {
      const button = [...document.querySelectorAll<HTMLElement>('[aria-label^="Open at:"]')].find(
        (item) => {
          const top = item.getBoundingClientRect().top;
          return top >= 0 && top < innerHeight;
        },
      );
      return button
        ? {
            name: button.getAttribute("aria-label")!,
            top: button.getBoundingClientRect().top,
          }
        : null;
    });
  // Wait for the list to render and measure the rows at the new position.
  let previous = "";
  await expect
    .poll(async () => {
      const current = JSON.stringify(await firstInView());
      const settled = current !== "null" && current === previous;
      previous = current;
      return settled;
    })
    .toBe(true);
  const before = (await firstInView())!;
  await page.getByRole("button", { name: before.name, exact: true }).click();
  await expect(page).toHaveURL(/\/reader\/[^/]+\?highlight=long-\d+$/);
  await waitForReaderReady(page);
  // Wait until the outgoing list has actually dropped its query observer.
  await expect(
    page.getByRole("heading", { name: "Highlights", exact: true, includeHidden: true }),
  ).toHaveCount(0);
  // Outlast the default five-minute lifetime of an inactive query.
  await page.clock.fastForward(6 * 60_000);
  await page.goBack();
  await expect(page).toHaveURL("/highlights");
  const returned = page.getByRole("button", { name: before.name, exact: true });
  await expect(returned).toBeVisible();
  expect(Math.abs((await returned.boundingBox())!.y - before.top)).toBeLessThanOrEqual(2);
});

test("Highlights search with no match offers to show everything again", async ({
  page,
  localBook,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.evaluate(async (bookId) => {
    const path = "/src/lib/db.ts";
    await (
      await import(path)
    ).addHighlight({
      id: "interface-review",
      bookId,
      spineItemId: "chapter",
      startOffset: 0,
      endOffset: 22,
      selectedText: "A thought worth keeping.",
      textBefore: "",
      textAfter: "",
      color: "yellow",
      createdAt: 1720000000000,
    });
  }, localBook.id);
  await page.goto("/highlights");
  const highlight = page.getByText("A thought worth keeping.", {
    exact: false,
  });
  await expect(highlight).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open at: A thought worth keeping." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const search = page.getByRole("searchbox");
  await search.fill("not present in this book");
  await expect(page.getByText("Nothing matches", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Show everything", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(highlight).toBeVisible();
  const yellow = page.getByRole("button", { name: "Yellow highlights" });
  await expect(yellow).toHaveAttribute("aria-pressed", "false");
  // Preserve compact desktop spacing. A phone gets a larger touch target.
  const target = (await yellow.boundingBox())!;
  expect([Math.round(target.width), Math.round(target.height)]).toEqual([30, 36]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(yellow).toHaveCSS("width", "36px");
  await expect(yellow).toHaveCSS("height", "44px");
});

test.describe("Mobile highlight durability", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  test("saves offline and supports keyboard activation and pointer cancellation", async ({
    page,
    localBook,
  }) => {
    await openLocalBook(page, localBook.id);
    for (let index = 0; index < 8; index++) await nextSpread(page);
    // Load the existing database module before taking the browser offline.
    await page.evaluate(async () => {
      const path = "/src/lib/db.ts";
      await import(path);
    });
    await selectPassage(page, { length: 25 });
    const yellow = page.getByRole("button", { name: "Highlight with yellow" });
    await expect(yellow).toBeVisible();
    await page.context().setOffline(true);
    await yellow.tap();
    const savedHighlights = () =>
      page.evaluate(async (bookId) => {
        const path = "/src/lib/db.ts";
        return (await import(path)).getBookHighlights(bookId);
      }, localBook.id);
    await expect
      .poll(async () => (await savedHighlights()).map((h: { color: string }) => h.color))
      .toEqual(["yellow"]);
    const passage = page
      .locator('[data-reader-spread-layer="current"] [data-highlight-id]')
      .first();
    await passage.tap();
    const remove = page.getByRole("button", { name: "Remove highlight" });
    await expect(remove).toBeVisible();
    await remove.dispatchEvent("pointerdown", {
      pointerId: 3,
      pointerType: "touch",
      bubbles: true,
      cancelable: true,
    });
    await remove.dispatchEvent("pointercancel", {
      pointerId: 3,
      pointerType: "touch",
      bubbles: true,
    });
    await expect(remove).toBeVisible();
    expect((await savedHighlights()).map((h: { color: string }) => h.color)).toEqual(["yellow"]);
    const green = page.getByRole("button", { name: "Highlight with green" });
    await green.focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await savedHighlights()).map((h: { color: string }) => h.color))
      .toEqual(["green"]);
    await remove.focus();
    await page.keyboard.press("Space");
    await expect.poll(savedHighlights).toEqual([]);
    await expect(remove).not.toBeVisible();
    await expect(passage).toHaveCount(0);
    await page.context().setOffline(false);
  });
});

/**
 * Highlights "nothing so <i>very</i> remarkable" on a phone. The passage mixes
 * plain and italic text, so the highlight crosses two formatting changes.
 */
async function highlightMixedFormatPassage(page: Page, bookId: string): Promise<Locator> {
  await openLocalBook(page, bookId);
  const current = page.locator('[data-reader-spread-layer="current"]');
  for (let index = 0; index < 12; index++) {
    if ((await current.getByText("remarkable in that").count()) > 0) break;
    await nextSpread(page);
  }
  await page.evaluate(() => {
    const root = document.querySelector('[data-reader-spread-layer="current"]')!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let start: Text | null = null;
    let end: Text | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      if (!start && text.includes("nothing so")) start = node as Text;
      if (start && text.includes("remarkable")) {
        end = node as Text;
        break;
      }
    }
    if (!start || !end) throw new Error("No mixed-format passage");
    const range = document.createRange();
    range.setStart(start, start.textContent!.indexOf("nothing"));
    range.setEnd(end, end.textContent!.indexOf("remarkable") + "remarkable".length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toMatch(/^nothing so\s+very\s+remarkable$/);
  await page.evaluate(() => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));
  const yellow = page.getByRole("button", { name: "Highlight with yellow" });
  await yellow.tap();
  await expect(yellow).toBeHidden();
  const marks = current.locator("[data-highlight-id]");
  await expect(marks.first()).toBeVisible();
  return marks;
}

test.describe("Touch highlights", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("a swipe that starts on a highlight turns the page", async ({ page, localBook }) => {
    const marks = await highlightMixedFormatPassage(page, localBook.id);
    await waitForReaderReady(page);
    const before = await currentPages(page);
    // Start on the part of the highlight farthest right, so a full swipe fits.
    const start = await marks.evaluateAll((elements) => {
      const rect = elements
        .flatMap((element) => [...element.getClientRects()])
        .sort((a, b) => b.left + b.right - (a.left + a.right))[0]!;
      return {
        x: (rect.left + rect.right) / 2,
        y: (rect.top + rect.bottom) / 2,
      };
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [start],
    });
    for (const distance of [20, 60, 100, 140, 180]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: Math.max(30, start.x - distance), y: start.y }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await cdp.detach();
    await expect.poll(() => currentPages(page)).not.toEqual(before);
    // The swipe is not also a tap that opens the highlight.
    await expect(page.getByRole("button", { name: "Remove highlight" })).toBeHidden();
  });
});

test("A pen draws a highlight as strokes, and takes them away with it", async ({
  page,
  localBook,
}) => {
  await page.goto(`/reader/${localBook.id}?nib=chisel`);
  await waitForReaderReady(page);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  const spread = page.locator('[data-reader-spread-layer="current"]');
  const strokes = spread.locator(".reader-marker-stroke");
  await expect(strokes).toHaveCount(0);

  await selectPassage(page, { index: 1, length: 20 });
  await page.getByRole("button", { name: "Highlight with yellow" }).click();
  const mark = spread.locator('mark[data-color="yellow"]').first();
  await expect(mark).toBeVisible();
  // The strokes stand in for the mark's own fill.
  await expect(strokes.first()).toBeVisible();
  await expect(spread.locator('[data-marker-ready="highlight"]')).toHaveCount(1);
  await expect(mark).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  await page.mouse.click(5, 5);
  await mark.click();
  await page.getByRole("button", { name: "Delete highlight" }).click();
  await expect(spread.locator("mark[data-color]")).toHaveCount(0);
  await expect(strokes).toHaveCount(0);
});

test("A pen draws on a highlight the book opens at, and lifts one off", async ({
  page,
  localBook,
}) => {
  // Each stroke's motion, as `[first clip, last clip, delay]`.
  await page.addInitScript(() => {
    localStorage.setItem("reader-paper-v1", JSON.stringify({ nib: "chisel", mark: "highlight" }));
    const moves: [string, string, number][] = [];
    (window as unknown as { penMoves: typeof moves }).penMoves = moves;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (this.classList.contains("reader-marker-stroke") && Array.isArray(keyframes))
        moves.push([
          String(keyframes[0]?.clipPath),
          String(keyframes.at(-1)?.clipPath),
          typeof options === "object" ? Number(options.delay ?? 0) : 0,
        ]);
      return animate.call(this, keyframes, options);
    };
  });
  const moves = () =>
    page.evaluate(() => (window as unknown as { penMoves: [string, string, number][] }).penMoves);
  const hidden = "inset(0 100% 0 0)";
  const shown = "inset(0 0 0 0)";

  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  const spread = page.locator('[data-reader-spread-layer="current"]');
  const text = await selectPassage(page, { index: 1, length: 20 });
  await page.getByRole("button", { name: "Highlight with yellow" }).click();
  await expect(spread.locator(".reader-marker-stroke").first()).toBeVisible();
  await expect.poll(moves).toContainEqual([hidden, shown, 0]);

  // From the Highlights page, the book opens at it and draws it on again.
  await page.goto("/highlights");
  await page
    .getByRole("button", { name: `Open at: ${text}` })
    .first()
    .click();
  await waitForReaderReady(page);
  const mark = spread.locator('mark[data-color="yellow"]').first();
  await expect(mark).toBeVisible();
  await expect.poll(moves).toContainEqual([hidden, shown, 300]);

  // Deleted, it is wiped away before it goes.
  await mark.click();
  await page.getByRole("button", { name: "Delete highlight" }).click();
  await expect.poll(moves).toContainEqual([shown, hidden, 0]);
  await expect(spread.locator(".reader-marker-stroke")).toHaveCount(0);
});

test("Without Debug, a pen chosen in Paper draws the page's highlights", async ({
  page,
  localBook,
}) => {
  await page.addInitScript(() => localStorage.setItem("reader-debug-enabled-v1", "false"));
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  await selectPassage(page, { index: 1, length: 20 });
  await page.getByRole("button", { name: "Highlight with yellow" }).click();
  const spread = page.locator('[data-reader-spread-layer="current"]');
  await expect(spread.locator('mark[data-color="yellow"]').first()).toBeVisible();
  await expect(spread.locator(".reader-marker-stroke")).toHaveCount(0);

  await page.mouse.click(5, 5);
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  await page.getByRole("button", { name: "Reading appearance", exact: true }).click();
  const chisel = page.getByRole("button", { name: "Chisel nib" });
  await chisel.click();
  await expect(chisel).toHaveAttribute("aria-pressed", "true");
  await expect(spread.locator(".reader-marker-stroke").first()).toBeAttached();
  await page.getByRole("button", { name: "Underline", exact: true }).click();
  await expect(spread.locator('[data-marker-ready="underline"]')).toHaveCount(1);
});
