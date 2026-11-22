import {
  expect,
  openReaderTools,
  test,
  waitForReaderReady,
  waitForSheet,
} from "./helpers/fixtures";
import { seedReadingHistory } from "./helpers/reading-history";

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
    await page.touchscreen.tap(195, 422);
    const tools = await openReaderTools(page);
    const card = tools.getByRole("button", { name: "History", exact: true });
    await expect(card).toContainText("3 reading days since");
    await card.tap();

    const history = await waitForSheet(page, "History");
    await expect(
      history.getByRole("heading", { name: "1 hour 15 minutes, on 3 days" }),
    ).toBeVisible();
    const days = history.locator("[data-history-day]");
    await expect(days).toHaveCount(3);
    // The newest day went back to a chapter already read.
    await expect(days.first()).toContainText("15 min");
    await expect(days.first()).toContainText("Back to p.");
    // Two visits on one day are one entry.
    await expect(days.nth(1)).toContainText("35 min");
    await expect(history.getByText("5 days away")).toBeVisible();
    await expect(history.getByText(/^Started reading on /)).toBeVisible();

    // Back returns to Reader tools.
    await history.getByRole("button", { name: "Back to reader tools" }).tap();
    await expect(card).toBeVisible();
  });

  test("a book not read yet has no History card", async ({
    page,
    localBook,
  }) => {
    await page.goto(`/reader/${localBook.id}`);
    await waitForReaderReady(page);
    await page.touchscreen.tap(195, 422);
    const tools = await openReaderTools(page);
    await expect(
      tools.getByRole("button", { name: "Contents", exact: true }),
    ).toBeVisible();
    await expect(
      tools.getByRole("button", { name: "History", exact: true }),
    ).toHaveCount(0);
  });
});

test("on a wider window, History is a panel of the tools sidebar", async ({
  page,
  localBook,
}) => {
  await seedReadingHistory(page, localBook.id);
  await page.goto(`/reader/${localBook.id}`);
  await waitForReaderReady(page);
  await page.mouse.move(200, 10);
  await page
    .getByRole("button", { name: "Open reader tools", exact: true })
    .click();
  const tools = page.getByRole("complementary", {
    name: "Reader tools",
    exact: true,
  });
  await tools.getByRole("button", { name: "History", exact: true }).click();
  await expect(
    tools.getByRole("heading", { name: "1 hour 15 minutes, on 3 days" }),
  ).toBeVisible();
  await expect(tools.locator("[data-history-day]")).toHaveCount(3);
});
