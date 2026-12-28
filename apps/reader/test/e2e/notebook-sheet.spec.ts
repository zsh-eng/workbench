import type { Locator, Page } from "@playwright/test";
import {
  test,
  expect,
  openLocalBook,
  openReaderTool,
  turnPastCover,
  showNotesCapsule,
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
          spineItemId: book!.spine[2].idref as string,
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

async function openNotebook(page: Page, bookId: string) {
  await openLocalBook(page, bookId);
  await turnPastCover(page);
  await showNotesCapsule(page);
  return openReaderTool(page, "Notebook", "Notebook");
}

const entryIds = (dialog: Locator) =>
  dialog
    .locator("[data-note-id]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-note-id")));

test("Saved quotes and reply previews use upright text", async ({ page, localBook }) => {
  await addHighlights(page, localBook.id, 1);
  const notebook = await openNotebook(page, localBook.id);
  const passage = "Passage 0. Words kept from the page.";
  const entry = notebook.getByRole("article").filter({ hasText: passage });
  await expect(entry.getByText(passage)).toHaveCSS("font-style", "normal");

  await entry.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Reply", exact: true }).click();
  await expect(notebook.getByTestId("note-quote").getByText(passage)).toHaveCSS(
    "font-style",
    "normal",
  );
});

test("Entries deleted in quick succession join one Undo toast, and Undo restores them in place", async ({
  page,
  localBook,
}) => {
  await addHighlights(page, localBook.id, 4);
  const notebook = await openNotebook(page, localBook.id);

  const before = await entryIds(notebook);
  expect(before).toHaveLength(4);

  // Delete the last two entries via the entry action menu.
  for (const id of before.slice(-2)) {
    await notebook.locator(`[data-note-id="${id}"] article`).click({ button: "right" });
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
  const notebook = await openNotebook(page, localBook.id);

  const input = notebook.getByRole("textbox", { name: "Write a note" });
  await input.fill("Parent thought in stream");
  await notebook.getByRole("button", { name: "Save note", exact: true }).click();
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
  await notebook.getByRole("button", { name: "Save note", exact: true }).click();

  const replyJump = notebook.locator(`[data-reply-jump="${parentId}"]`);
  await expect(replyJump).toBeVisible();
  await expect(replyJump).toContainText("Parent thought in stream");
  await replyJump.click();
  await expect(notebook.locator(`[data-note-id="${parentId}"] article`)).toHaveClass(/ring-2/);

  // Back button closes the pushed Stream Notebook cleanly.
  await notebook.getByRole("button", { name: "Back to book" }).click();
  await expect(notebook).toHaveCount(0);
});

test("Swipe to reply can be taken back, interrupted or committed", async ({ page, localBook }) => {
  await addHighlights(page, localBook.id, 3);
  const notebook = await openNotebook(page, localBook.id);
  const card = notebook.getByRole("article").nth(1);
  await expect(card).toBeInViewport();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchCancel" | "touchEnd", x?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y, id: 1 }],
    });
  const y = await card.evaluate((el) => {
    const { top, height } = el.getBoundingClientRect();
    return Math.round(top + height / 2);
  });
  const badge = card.locator("..").locator("[data-armed]");
  const reply = notebook.getByTestId("note-quote");
  const arm = async () => {
    await touch("touchStart", 300);
    await touch("touchMove", 260);
    await touch("touchMove", 180);
    await expect(badge).toBeVisible();
  };

  await arm();
  await touch("touchMove", 282);
  await touch("touchEnd");
  await expect(badge).toHaveCount(0);
  await expect(reply).toHaveCount(0);

  await arm();
  await touch("touchCancel");
  await expect(card).toHaveCSS("transform", "none");
  await expect(reply).toHaveCount(0);

  await arm();
  await touch("touchEnd");
  await expect(reply).toContainText("Passage 1.");
  await notebook.getByRole("button", { name: "Cancel reply" }).tap();
  await expect(reply).toHaveCount(0);
});
