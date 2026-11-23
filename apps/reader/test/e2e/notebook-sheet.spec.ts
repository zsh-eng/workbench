import type { CDPSession, Locator, Page } from "@playwright/test";
import {
  test,
  expect,
  openLocalBook,
  openReaderTool,
  recordSheetMotion,
  waitForSheetToRest,
} from "./helpers/fixtures";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

async function addHighlights(page: Page, bookId: string, count: number) {
  await page.evaluate(
    async ({ bookId, count }) => {
      const data = await import("/src/lib/db.ts");
      const books = await data.getAllBooks();
      const book = books.find((item: { id: string }) => item.id === bookId);
      for (let index = 0; index < count; index++)
        await data.addHighlight({
          id: `h-${index}`,
          bookId,
          spineItemId: book.spine[2].idref as string,
          startOffset: 40 + index * 30,
          endOffset: 60 + index * 30,
          selectedText: `Passage ${index}. Words kept from the page.`,
          textBefore: "",
          textAfter: "",
          color: "yellow",
          createdAt: 1720000000000 + index * 1000,
        });
    },
    { bookId, count },
  );
}

/** A finger that swipes a Notebook entry away. */
async function swipeAway(page: Page, cdp: CDPSession, id: string) {
  const rect = (await page
    .locator(`[data-note-id="${id}"] article`)
    .boundingBox())!;
  const x = rect.x + rect.width * 0.25;
  const y = rect.y + Math.min(20, rect.height / 2);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  for (const dx of [12, 30, 55, 80, 100])
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + dx, y }],
    });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

const entryIds = (sheet: Locator) =>
  sheet
    .locator("[data-note-id]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-note-id")));

for (const place of ["medium", "full"] as const)
  test(`Entries swiped away one after another leave the Notebook ${place === "full" ? "at full height" : "at its detent"}, and Undo puts them back in place`, async ({
    page,
    localBook,
  }) => {
    await addHighlights(page, localBook.id, place === "medium" ? 6 : 4);
    await openLocalBook(page, localBook.id);
    await page.touchscreen.tap(195, 422);
    const notebook = await openReaderTool(page, "Notebook", "Notebook");
    await waitForSheetToRest(notebook);
    const cdp = await page.context().newCDPSession(page);
    if (place === "full") {
      // A finger on the sheet's handle drags it up to full height.
      const handle = (await notebook
        .locator(".detent-sheet-handle")
        .first()
        .boundingBox())!;
      await cdp.send("Input.synthesizeScrollGesture", {
        x: handle.x + handle.width / 2,
        y: handle.y + handle.height / 2,
        yDistance: -500,
        gestureSourceType: "touch",
        speed: 1200,
      });
      await waitForSheetToRest(notebook);
      await expect(
        notebook.getByRole("textbox", { name: "Write a note" }),
      ).toBeInViewport();
    }
    const before = await entryIds(notebook);
    expect(before).toHaveLength(place === "medium" ? 6 : 4);

    // The sheet's top edge is sampled each frame.
    const recorded = await recordSheetMotion(notebook);
    for (const id of before.slice(0, 2)) {
      await swipeAway(page, cdp, id!);
      await page.waitForTimeout(120);
    }
    await expect.poll(() => entryIds(notebook)).toEqual(before.slice(2));
    await waitForSheetToRest(notebook);
    const { tops } = await recorded();
    // A detent keeps its top edge: only the part below the screen changes.
    // At full height the sheet keeps its height, as UIKit's large detent
    // does, so the entries leave room at the bottom and the top stays put.
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(
      place === "medium" ? 1 : 2,
    );

    // Both swipes joined one toast, so its Undo brings both entries back
    // where they were.
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => entryIds(notebook)).toEqual(before);
    await waitForSheetToRest(notebook);
    if (place === "full")
      await expect(
        notebook.getByRole("textbox", { name: "Write a note" }),
      ).toBeInViewport();
  });
