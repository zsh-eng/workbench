import { expect, test } from "./helpers/fixtures";
import { DATABASE_MODULE } from "./helpers/global-setup";
import { seedReadingVisits } from "./kit/reading-visits";

test.use({ viewport: { width: 390, height: 844 } });

test("Sessions counts finishes and folds brief returns into reading time", async ({
  page,
}) => {
  await page.goto("/");
  await seedReadingVisits(page);
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByRole("button", { name: "Statistics", exact: true }).click();
  const totals = page.locator("dl dd");
  await expect(totals).toHaveText(["40 min", "2", "20 min", "1"]);
  await expect(page.getByText("Book finished", { exact: true })).toBeVisible();
  const byBook = page.getByRole("region", { name: "Time by book" });
  await expect(byBook.getByText("1 visit", { exact: true })).toHaveCount(2);
  await expect(
    page.getByRole("region", { name: "Recent" }).getByRole("listitem"),
  ).toHaveCount(2);

  await page.getByRole("button", { name: "Week" }).click();
  await expect(totals).toHaveText(["10 min", "1", "10 min", "0"]);
  await expect(byBook.getByRole("button")).toHaveCount(1);
  await expect(page.getByRole("img", { name: /your longest day/ })).toHaveCount(
    1,
  );
  await page.getByRole("button", { name: /Visits on/ }).click();
  const detail = page.getByRole("region", { name: "Visits on selected day" });
  await expect(detail.getByRole("listitem")).toHaveCount(1);
  await expect(detail).toContainText("10 min");
  await detail.getByRole("button", { name: "Close" }).click();
  await expect(detail).toHaveCount(0);
  expect(
    await page.evaluate(async (path) => {
      const { syncV2Db } = await import(path);
      return syncV2Db.readingSessions.count();
    }, DATABASE_MODULE),
  ).toBe(4);
});

test("a finish alone counts and a deleted finish disappears while Sessions is open", async ({
  page,
  localBook,
}) => {
  await page.evaluate(
    async ({ path, bookId }) => {
      const { syncV2Db } = await import(path);
      const timestamp = Date.now();
      await syncV2Db.readingState.put({
        id: "finish",
        bookId,
        status: "finished",
        timestamp,
        createdAt: timestamp,
        isDeleted: false,
      });
    },
    { path: DATABASE_MODULE, bookId: localBook.id },
  );
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByRole("button", { name: "Statistics", exact: true }).click();
  await expect(page.locator("dl dd")).toHaveText(["0 min", "0", "0 min", "1"]);
  await expect(
    page.getByText("No reading time recorded in this period."),
  ).toBeVisible();
  await page.evaluate(async (path) => {
    const { syncV2Db } = await import(path);
    await syncV2Db.readingState.update("finish", { isDeleted: true });
  }, DATABASE_MODULE);
  await expect(page.getByText("No reading yet")).toBeVisible();
});
