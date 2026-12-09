import type { Locator, Page } from "@playwright/test";
import {
  test,
  expect,
  openLocalBook,
  openReaderTool,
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

const entryIds = (dialog: Locator) =>
  dialog
    .locator("[data-note-id]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-note-id")));

test("Entries deleted in quick succession join one Undo toast, and Undo restores them in place", async ({
  page,
  localBook,
}) => {
  await addHighlights(page, localBook.id, 4);
  await openLocalBook(page, localBook.id);
  await page.touchscreen.tap(195, 422);
  const notebook = await openReaderTool(page, "Notebook", "Notebook");
  await expect(notebook).toBeVisible();

  const before = await entryIds(notebook);
  expect(before).toHaveLength(4);

  // Delete the last two entries via the entry action menu.
  for (const id of before.slice(-2)) {
    await notebook
      .locator(`[data-note-id="${id}"] article`)
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(notebook.locator(`[data-note-id="${id}"]`)).toHaveCount(0);
  }
  await expect.poll(() => entryIds(notebook)).toEqual(before.slice(0, 2));

  // Both deletions joined one batched Undo toast; Undo puts both back in order.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => entryIds(notebook)).toEqual(before);
});

test("Stream Notebook supports note-to-note replies, jump to parent, and Back button close", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  await page.touchscreen.tap(195, 422);
  const notebook = await openReaderTool(page, "Notebook", "Notebook");
  await expect(notebook).toBeVisible();

  const input = notebook.getByRole("textbox", { name: "Write a note" });
  await input.fill("Parent thought in stream");
  await notebook
    .getByRole("button", { name: "Save note", exact: true })
    .click();
  const parentRow = notebook
    .locator("[data-note-id]")
    .filter({ hasText: "Parent thought in stream" });
  await expect(parentRow).toBeVisible();
  const parentId = (await parentRow.getAttribute("data-note-id"))!;

  // Reply to the standalone note via context menu.
  await parentRow.locator("article").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Reply", exact: true }).click();
  await expect(notebook.locator('[data-reply-banner="true"]')).toContainText(
    "Parent thought in stream",
  );
  await input.fill("Follow-up on parent thought");
  await notebook
    .getByRole("button", { name: "Save note", exact: true })
    .click();

  const replyJump = notebook.locator(`[data-reply-jump="${parentId}"]`);
  await expect(replyJump).toBeVisible();
  await expect(replyJump).toContainText("Parent thought in stream");
  await replyJump.click();
  await expect(
    notebook.locator(`[data-note-id="${parentId}"] article`),
  ).toHaveClass(/ring-2/);

  // Back button closes the pushed Stream Notebook cleanly.
  await notebook.getByRole("button", { name: "Back to book" }).click();
  await expect(notebook).toHaveCount(0);
});
