import type { Page } from "@playwright/test";
import {
  expect,
  nextSpread,
  openLocalBook,
  selectPassage,
  waitForReaderReady,
} from "./helpers/fixtures";

import { test } from "./helpers/profile-test";
import {
  chooseCue,
  selectLastLine,
  tapWithoutClick,
} from "./kit/reader-select-across";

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

test("Extend selects once and draws the chosen underline before pages return", async ({
  page,
  localBook,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("reader-debug-enabled-v1", "false");
    localStorage.setItem(
      "reader-paper-v1",
      JSON.stringify({ nib: "chisel", mark: "underline" }),
    );
  });
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  const original = await selectLastLine(page);
  const cue = page.locator('[data-selection-cue="extend"]');
  const rest = (await cue.getAttribute("aria-label"))!.match(/“(.+)”$/)![1]!;
  const ranges = await page.evaluateHandle(() => {
    const seen = new Set<string>();
    document.addEventListener("selectionchange", () => {
      const selection = getSelection();
      if (
        selection &&
        !selection.isCollapsed &&
        document
          .querySelector("[data-reader-scroll-content]")
          ?.contains(selection.anchorNode)
      )
        seen.add(selection.toString());
    });
    return seen;
  });
  await cue.tap();
  const column = page.locator("[data-reader-scroll-content]");
  await expect(column).toHaveAttribute("data-marker-ready", "underline");
  const yellow = page.getByRole("button", { name: "Highlight with yellow" });
  await expect(yellow).toHaveCount(1);
  await expect(yellow).toBeVisible();
  expect((await ranges.evaluate((seen) => [...seen])).map(words)).toEqual([
    words(original + " " + rest),
  ]);
  await yellow.tap();
  const strokes = column.locator(".reader-marker-stroke");
  await expect
    .poll(() =>
      strokes.evaluateAll((lines) =>
        lines.some((line) =>
          line
            .getAnimations()
            .some((animation) => animation.playState === "running"),
        ),
      ),
    )
    .toBe(true);
  await expect(column).toHaveCount(0);
  const pageInk = page.locator(
    '[data-reader-spread-layer="current"] [data-marker-ready="underline"] .reader-marker-stroke',
  );
  await expect(pageInk.first()).toBeVisible();
  expect(
    await pageInk.evaluateAll(
      (lines) => lines.flatMap((line) => line.getAnimations()).length,
    ),
  ).toBe(0);
  await expect
    .poll(async () =>
      (await savedHighlightTexts(page, localBook.id)).map(words),
    )
    .toEqual([words(original + " " + rest)]);
});

test("Extend underlines both paragraphs when a page ends between blocks", async ({
  page,
  localBook,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "reader-paper-v1",
      JSON.stringify({ nib: "chisel", mark: "underline" }),
    );
  });
  await openLocalBook(page, localBook.id);
  await nextSpread(page);
  const original = await selectLastLine(page);
  const cue = page.locator('[data-selection-cue="extend"]');
  const rest = (await cue.getAttribute("aria-label"))!.match(/“(.+)”$/)![1]!;
  await cue.tap();
  const column = page.locator("[data-reader-scroll-content]");
  await expect(column).toHaveAttribute("data-marker-ready", "underline");
  const yellow = page.getByRole("button", { name: "Highlight with yellow" });
  await expect(yellow).toHaveCount(1);
  await expect(yellow).toBeVisible();
  const compact = (s: string) => s.replace(/\s/g, "");
  const expected = compact(original + rest);
  expect(compact(await page.evaluate(() => getSelection()!.toString()))).toBe(
    expected,
  );
  await yellow.tap();
  const markedText = async (root: typeof column) =>
    compact(
      (await root.locator("mark[data-highlight-id]").allTextContents()).join(
        "",
      ),
    );
  await expect.poll(() => markedText(column)).toBe(expected);
  await expect(column).toHaveCount(0);
  expect((await savedHighlightTexts(page, localBook.id)).map(compact)).toEqual([
    expected,
  ]);
  const current = page.locator('[data-reader-spread-layer="current"]');
  expect(await markedText(current)).toBe(compact(rest));
  await expect(current.locator(".reader-marker-stroke").first()).toBeVisible();
});

const prototypes = ["Extend selection", "Follow the handle"];
for (const variant of ["Small tab", ...prototypes]) {
  test(
    variant + " can continue from the first words of the bottom line",
    async ({ page, localBook }) => {
      // The sentence that crosses the break starts later on this same line.
      await page.setViewportSize({ width: 390, height: 700 });
      await page.goto("/");
      await chooseCue(page, variant);
      for (let turn = 0; turn < 6; turn++) await nextSpread(page);
      const original = await selectLastLine(page, "“Oh dear!");
      const cue = page.locator(
        variant === "Small tab"
          ? "[data-reader-spill-tab=end]"
          : "[data-selection-cue]",
      );
      expect(original).toBe("“Oh dear!");
      expect(await page.evaluate(() => getSelection()!.toString())).toBe(
        original,
      );
      const box = (await cue.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(112);
      const selectedText = async () =>
        words(await page.evaluate(() => getSelection()!.toString()));
      const line = "“Oh dear! Oh dear! I shall be late!” (when she";
      if (variant !== "Follow the handle") {
        const beyond = (await cue.getAttribute("aria-label"))!.match(
          /“(.+)”$/,
        )![1]!;
        await cue.tap();
        await expect.poll(selectedText).toBe(words(line + " " + beyond));
      } else {
        const x = box.x + box.width * 0.8;
        await page.mouse.move(x, box.y + 15);
        await page.mouse.down();
        await page.mouse.move(x, box.y + 36, { steps: 4 });
        await page.mouse.up();
        await expect.poll(selectedText).toContain(line + " thought");
      }
      const yellow = page.getByRole("button", {
        name: "Highlight with yellow",
      });
      await expect(
        page.locator('[data-reader-scroll-stage="settled"]'),
      ).toBeVisible();
      await expect(yellow).toHaveCount(1);
      await expect(yellow).toBeVisible();
      const selected = await selectedText();
      expect(selected.startsWith(line + " thought")).toBe(true);
      await yellow.tap();
      await expect
        .poll(async () =>
          (await savedHighlightTexts(page, localBook.id)).map(words),
        )
        .toEqual([selected]);
    },
  );
}

for (const variant of prototypes) {
  test(
    variant + " releases the page on an outside tap without a browser click",
    async ({ page, localBook }) => {
      await page.goto("/");
      await chooseCue(page, variant);
      for (let turn = 0; turn < 6; turn++) await nextSpread(page);
      await selectLastLine(page);
      const last = page
        .locator(
          '[data-reader-spread-layer="current"] p[data-reader-block-id] > span',
        )
        .last();
      const original = await last.innerText();
      const rect = (await last.boundingBox())!;
      await tapWithoutClick(page, rect.x + 25, rect.y + rect.height / 2);
      expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(
        false,
      );
      const cue = page.locator("[data-selection-cue]");
      await expect(cue).toBeVisible();
      // Losing visibility mid-press cancels the cue even if the original
      // pointer is still down when the next touch arrives.
      const box = (await cue.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + 18);
      await page.mouse.down();
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      await tapWithoutClick(page, 310, 410);
      await expect(cue).toHaveCount(0);
      await page.mouse.up();
      await expect(
        page.getByRole("button", { name: "Highlight with yellow" }),
      ).toHaveCount(0);
      expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
      await expect(last).toHaveText(original);

      // The same outside tap also releases the selection in the column.
      await selectLastLine(page);
      await cue.tap();
      await expect(
        page.locator('[data-reader-scroll-stage="settled"]'),
      ).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => getSelection()!.toString()))
        .toContain("rabbit-hole");
      const highlight = page.getByRole("button", {
        name: "Highlight with yellow",
      });
      await expect(highlight).toHaveCount(1);
      await expect(highlight).toBeVisible();
      await tapWithoutClick(page, 110, 175);
      await expect(page.locator("[data-reader-scroll-stage]")).toHaveCount(0);
      await expect(last).toHaveText(original);
      await page.touchscreen.tap(310, 410);
      await expect(last).not.toHaveText(original);
      expect(await savedHighlightTexts(page, localBook.id)).toEqual([]);
    },
  );

  test(
    variant + " saves the selected words across a page break",
    async ({ page, localBook }) => {
      await page.goto("/");
      await chooseCue(page, variant);
      for (let turn = 0; turn < 6; turn++) await nextSpread(page);
      const original = words(await selectLastLine(page));
      const tab = page.getByRole("button", {
        name: /^Extend selection to page 8/,
      });
      await expect(tab).toBeVisible();
      const rest = words(
        (await tab.getAttribute("aria-label"))!.match(/“(.+)”$/)![1]!,
      );
      const full = original + " " + rest;
      const selected = async () =>
        words(await page.evaluate(() => getSelection()!.toString()));
      if (variant === "Extend selection") {
        await page.evaluate(() =>
          document.addEventListener(
            "pointerup",
            () => getSelection()!.removeAllRanges(),
            { capture: true, once: true },
          ),
        );
        await tab.tap();
        await expect.poll(selected).toBe(full);
      } else {
        const box = (await tab.boundingBox())!;
        const x = box.x + box.width * 0.82,
          y = box.y + 15;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 9, { steps: 3 });
        await page.mouse.up();
        await expect(tab).toBeVisible();
        expect(await selected()).toBe(original);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.evaluate(() => getSelection()!.removeAllRanges());
        await page.mouse.move(x, y + 24, { steps: 4 });
        await expect.poll(selected).toContain(original + " feet");
        await page.mouse.move(x, y - 12, { steps: 4 });
        await expect.poll(selected).toBe(original);
        await page.mouse.move(box.x + 55, y + 14, { steps: 4 });
        await expect.poll(selected).toContain(original + " feet");
        await page.mouse.up();
      }
      const yellow = page.getByRole("button", {
        name: "Highlight with yellow",
      });
      // The top island fades out while the bottom one comes in.
      await expect(yellow).toHaveCount(1);
      await expect(yellow).toBeVisible();
      const expected = await selected();
      expect(expected).toContain(original + " feet");
      expect(full.startsWith(expected)).toBe(true);
      if (variant === "Follow the handle") expect(expected).not.toBe(full);
      await yellow.tap();
      await expect
        .poll(async () =>
          (await savedHighlightTexts(page, localBook.id)).map(words),
        )
        .toEqual([expected]);
    },
  );
}

test("holding the cue can select past the sentence and pulling back restores the page selection", async ({
  page,
  localBook,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("reader-debug-enabled-v1", "true");
    localStorage.setItem("reader-debug-page-selection", "follow");
  });
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  const original = words(await selectLastLine(page));
  const box = (await page
    .locator('[data-selection-cue="follow"]')
    .boundingBox())!;
  const x = box.x + box.width * 0.85,
    y = box.y + 15;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 55, { steps: 6 });
  const selected = async () =>
    words(await page.evaluate(() => getSelection()!.toString()));
  await expect.poll(selected).toContain("In another moment");
  await page.mouse.move(x, y - 15, { steps: 8 });
  await page.mouse.up();
  await expect.poll(selected).toBe(original);
  const yellow = page.getByRole("button", { name: "Highlight with yellow" });
  await expect(yellow).toHaveCount(1);
  await yellow.tap();
  await expect
    .poll(async () =>
      (await savedHighlightTexts(page, localBook.id)).map(words),
    )
    .toEqual([original]);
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
    name: /^Extend selection to page/,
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
