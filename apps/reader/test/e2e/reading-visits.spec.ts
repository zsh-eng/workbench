import { expect, test } from "./helpers/fixtures";
import { DATABASE_MODULE } from "./helpers/global-setup";
import { seedReadingVisits } from "./kit/reading-visits";

test.use({ viewport: { width: 390, height: 844 } });

// The design fixture supplies metadata only. A reading book may be
// prefetched by the Library even when we immediately switch to Journal.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/files/elements-middlemarch", (route) => route.fulfill({ status: 404 }));
});

test("Sessions counts finishes and folds brief returns into reading time", async ({ page }) => {
  await page.goto("/");
  await seedReadingVisits(page);
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByRole("button", { name: "Statistics", exact: true }).click();
  const totals = page.locator("dl dd");
  await expect(totals).toHaveText(["40 min", "2", "20 min", "1"]);
  await expect(page.getByText("Book finished", { exact: true })).toBeVisible();
  const byBook = page.getByRole("region", { name: "Time by book" });
  await expect(byBook.getByText("1 visit", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Recent" }).getByRole("listitem")).toHaveCount(2);

  await page.getByRole("button", { name: "Week" }).click();
  await expect(totals).toHaveText(["10 min", "1", "10 min", "0"]);
  await expect(byBook.getByRole("button")).toHaveCount(1);
  await expect(page.getByRole("img", { name: /your longest day/ })).toHaveCount(1);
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
  await expect(page.locator("dl dd")).toHaveText(["—", "—", "0", "1"]);
  await expect(page.getByText("No reading time recorded in this period.")).toBeVisible();
  await page.evaluate(async (path) => {
    const { syncV2Db } = await import(path);
    await syncV2Db.readingState.update("finish", { isDeleted: true });
  }, DATABASE_MODULE);
  await expect(page.getByText("No reading yet")).toBeVisible();
});

test.describe("touch chart", () => {
  test.use({ hasTouch: true });
  test("tap pins one duration across focus changes, day links still restore visits", async ({
    page,
  }) => {
    await page.goto("/");
    await seedReadingVisits(page);
    await page.goto("/reading-sessions?period=week");
    const chart = page.locator('[aria-label="Reading time by period"]');
    const bar = chart.getByRole("button").last();
    const label = chart.getByText(/ · /);
    await bar.tap();
    await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
    await page.reload();
    await expect(label).toContainText("10 min");
    await page.keyboard.press("Escape");
    await expect(label).toHaveCount(0);
    await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
    await expect(page.getByRole("region", { name: "Visits on selected day" })).toBeVisible();
    await bar.tap();
    await expect(label).toHaveCount(0);
    for (const name of ["Month", "Year", "All"]) {
      const period = page.getByRole("button", { name, exact: true });
      await period.tap();
      await expect(label).toHaveCount(0);
      await bar.tap();
      await period.focus();
      await expect(bar).toHaveAttribute("aria-pressed", "true");
      await expect(label).toHaveText(
        new RegExp(" · " + (await bar.getAttribute("aria-description")) + "$"),
      );
      if (name !== "Month") await expect(page).not.toHaveURL(/day=/);
      await bar.tap();
      await expect(label).toHaveCount(0);
      await period.focus();
      await page.keyboard.press("Tab");
      await bar.focus();
      await expect(label).toBeVisible();
      await bar.press("Enter");
      await expect(bar).toHaveAttribute("aria-pressed", "true");
      if (name !== "Month") {
        await period.focus();
        await expect(label).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(label).toHaveCount(0);
        await expect(bar).toHaveAttribute("aria-pressed", "false");
        await expect(period).toBeFocused();
        await bar.focus();
        await expect(label).toBeVisible();
      }
    }
  });
});
