import { test, expect } from "./helpers/fixtures";
import { seedHighlightBooks } from "./kit/highlight-books";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await seedHighlightBooks(page);
  await page.reload();
  await page.getByRole("link", { name: "Highlights", exact: true }).tap();
  // Both headers contain Search while the Library fades out.
  await expect(page.getByRole("heading", { name: "Highlights", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Search", exact: true })).toHaveCount(1);
});

test("the book cover stays below the pinned header when scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 400 });
  await page.locator("[data-book]").first().tap();
  const cover = page.getByRole("button", { name: "Open Walden", exact: true });
  await expect(cover).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 195));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(165);
  const header = page
    .locator("header")
    .filter({ has: page.getByRole("button", { name: "Books", exact: true }) });
  const box = (await header.boundingBox())!;
  await expect
    .poll(async () => (await cover.boundingBox())!.y)
    .toBeGreaterThanOrEqual(box.y + box.height);
});

test("Books opens one notebook and returns to the selected row", async ({ page }) => {
  const list = page.getByRole("list", {
    name: "Books with highlights and notes",
  });
  const rows = list.getByRole("button");
  await expect(rows).toHaveCount(3);
  await expect(list.locator("img")).toHaveCount(3);
  await expect(rows.first()).toContainText("Walden");
  await expect(rows.first()).toContainText("4 passages");
  await rows.first().tap();
  await expect(page).toHaveURL(/book=walden-/);
  await expect(page.getByRole("button", { name: "Books", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: /^Open at:/ })).toHaveCount(4);
  await expect(page.getByText("Call me Ishmael.")).toHaveCount(0);
  await page.getByRole("button", { name: "Notes", exact: true }).tap();
  await expect(page.getByRole("button", { name: /^Open at:/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Books", exact: true }).tap();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toBeFocused();
  await rows.last().tap();
  await expect(page.getByRole("button", { name: "Open at: Call me Ishmael." })).toBeVisible();
  await page.goBack();
  await expect(rows.last()).toBeFocused();
});

test("search finds passages across books, including notes, and closes onto Books", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Search", exact: true }).tap();
  await page.getByRole("searchbox").press("Enter");
  await expect(page).toHaveURL("/highlights");
  await page.getByRole("searchbox").fill("book club");
  await expect(page.getByText(/Ask the book club/)).toBeVisible();
  await page.getByRole("button", { name: "Close search" }).tap();
  await expect(page.locator("[data-book]")).toHaveCount(3);
  await page.getByRole("button", { name: "Passages", exact: true }).tap();
  await expect(page.getByRole("button", { name: /^Open at:/ })).toHaveCount(6);
  await page.getByRole("button", { name: "Blue highlights" }).tap();
  await expect(page.getByRole("button", { name: /^Open at:/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Recent", exact: true }).tap();
  await expect(page).toHaveURL(/view=recent.*colors=blue/);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Open at:/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Blue highlights" }).tap();
  await expect(page.getByRole("button", { name: /^Open at:/ })).toHaveCount(6);
  await expect(page.locator("[data-section^='day:']").first()).toBeVisible();
});

test("Back restores a scrolled book index", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 335 });
  const last = page.locator("[data-book]").last();
  await last.scrollIntoViewIfNeeded();
  const top = await page.evaluate(() => window.scrollY);
  expect(top).toBeGreaterThan(0);
  await last.tap();
  await page.getByRole("button", { name: "Books", exact: true }).tap();
  await expect(last).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(top);
});
