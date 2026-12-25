import {
  expect,
  openReaderTools,
  test,
  turnPastCover,
  waitForReaderReady,
  waitForSheet,
} from "./helpers/fixtures";
import { seedReadingHistory } from "./helpers/reading-history";
import { DATABASE_MODULE } from "./helpers/global-setup";

// Reader tools → History: the open book's reading, a day at a time, from
// the sessions the Reader records.

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("History lists each day read, with its time away and where it began", async ({
    page,
    localBook,
  }) => {
    await seedReadingHistory(page, localBook.id);
    await page.goto(`/reader/${localBook.id}`);
    await waitForReaderReady(page);
    await turnPastCover(page);
    await page.touchscreen.tap(195, 422);
    const tools = await openReaderTools(page);
    const card = tools.getByRole("button", { name: "History", exact: true });
    await expect(card).toContainText("3 reading days since");
    await card.tap();

    const history = await waitForSheet(page, "History");
    await expect(history.getByText("1 hr 15 min over 3 days")).toBeVisible();
    const days = history.locator("[data-history-day]");
    await expect(days).toHaveCount(3);
    // The newest day went back to a chapter already read.
    await expect(days.first()).toContainText("15 min");
    await expect(days.first()).toContainText("back to p");
    // Two visits on one day are one entry.
    await expect(days.nth(1)).toContainText("35 min");
    await expect(history.getByText("5 days away")).toBeVisible();
    await expect(history.getByText(/^Started \w{3} \d/)).toBeVisible();

    // Back returns to Reader tools.
    await history.getByRole("button", { name: "Back to reader tools" }).tap();
    await expect(card).toBeVisible();
  });

  test("a long jump back records active time without teaching a reading pace", async ({
    page,
    localBook,
  }) => {
    await seedReadingHistory(page, localBook.id, [[2, 10, 30, [9, 95], [1, 0]]]);
    await page.goto(`/reader/${localBook.id}`);
    await waitForReaderReady(page);
    await turnPastCover(page);
    await page.touchscreen.tap(195, 422);
    const tools = await openReaderTools(page);
    await tools.getByRole("button", { name: "History", exact: true }).tap();
    const history = await waitForSheet(page, "History");
    await expect(history.getByText("30 min over 1 day.", { exact: true })).toBeVisible();
    await expect(history.locator("[data-history-day]")).toContainText("p.");
  });

  test("a book not read yet has no History card", async ({ page, localBook }) => {
    await page.goto(`/reader/${localBook.id}`);
    await waitForReaderReady(page);
    await turnPastCover(page);
    await page.touchscreen.tap(195, 422);
    const tools = await openReaderTools(page);
    await expect(tools.getByRole("button", { name: "Contents", exact: true })).toBeVisible();
    await expect(tools.getByRole("button", { name: "History", exact: true })).toHaveCount(0);
  });
});

test("a mark during a brief open stays in History without adding time in Highlights", async ({
  page,
  localBook,
}) => {
  await seedReadingHistory(page, localBook.id, [[1, 9, 0.1, [0, 0], [0, 0]]]);
  await page.evaluate(
    async ({ path, bookId }) => {
      const { syncV2Db: db } = await import(path);
      const { startedAt } = await db.readingSessions.get("history-0");
      await db.highlights.put({
        id: "glance",
        bookId,
        spineItemId: "chapter-1",
        startOffset: 0,
        endOffset: 20,
        selectedText: "Down the Rabbit-Hole",
        textBefore: "",
        textAfter: "",
        color: "yellow",
        createdAt: startedAt + 2_000,
        isDeleted: false,
      });
    },
    { path: DATABASE_MODULE, bookId: localBook.id },
  );
  await page.getByRole("link", { name: "Highlights", exact: true }).click();
  const book = page.locator("aside").filter({ hasText: "Lewis Carroll" });
  await expect(book).toBeVisible();
  await expect(book).not.toContainText("1 min read");
  await book.getByRole("button", { name: "Open book" }).click();
  await waitForReaderReady(page);
  await page.mouse.move(200, 10);
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  const tools = page.getByRole("complementary", {
    name: "Reader tools",
    exact: true,
  });
  await tools.getByRole("button", { name: "History", exact: true }).click();
  const day = tools.locator("[data-history-day]").filter({ hasText: "Yesterday" });
  await expect(day.getByRole("img", { name: "1 mark" })).toBeVisible();
  await expect(day).toContainText("0 min");
});

test("on a wider window, History is a panel of the tools sidebar", async ({ page, localBook }) => {
  await seedReadingHistory(page, localBook.id);
  await page.goto(`/reader/${localBook.id}`);
  await waitForReaderReady(page);
  await page.mouse.move(200, 10);
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  const tools = page.getByRole("complementary", {
    name: "Reader tools",
    exact: true,
  });
  await tools.getByRole("button", { name: "History", exact: true }).click();
  await expect(tools.getByText("1 hr 15 min over 3 days")).toBeVisible();
  await expect(tools.locator("[data-history-day]")).toHaveCount(3);
});

test.describe("a book read over months", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("a month read long ago is one line, and a tap opens its days", async ({
    page,
    localBook,
  }) => {
    // Four days in a row two months ago, then two days this week.
    await seedReadingHistory(page, localBook.id, [
      [64, 21, 20, [0, 0], [0, 50]],
      [63, 21, 20, [0, 50], [1, 0]],
      [62, 21, 20, [1, 0], [1, 50]],
      [61, 21, 20, [1, 50], [2, 0]],
      [3, 21, 15, [2, 0], [2, 50]],
      [1, 21, 15, [2, 50], [3, 0]],
    ]);
    await page.goto(`/reader/${localBook.id}`);
    await waitForReaderReady(page);
    await turnPastCover(page);
    await page.touchscreen.tap(195, 422);
    const tools = await openReaderTools(page);
    await tools.getByRole("button", { name: "History", exact: true }).tap();

    const history = await waitForSheet(page, "History");
    const days = history.locator("[data-history-day]");
    const months = history.locator("[data-history-month]");
    // The four days fall in one month or across two; a month of one or
    // two days stays as its days.
    const folded = await months.count();
    expect(folded).toBeGreaterThan(0);
    const before = await days.count();
    expect(before).toBeLessThan(6);
    const month = months.first().getByRole("button");
    await expect(month).toHaveAttribute("aria-expanded", "false");
    await month.tap();
    await expect(month).toHaveAttribute("aria-expanded", "true");
    expect(await days.count()).toBeGreaterThan(before);
    await month.tap();
    await expect(days).toHaveCount(before);
  });
});
