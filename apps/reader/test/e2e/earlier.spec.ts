import { test } from "./helpers/profile-test";
import { expect, waitForArrival, chooseFirstBook, SAMPLE_EPUB_PATH } from "./helpers/fixtures";
import type { Page } from "@playwright/test";
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
async function addHistory(page: Page, extra = false) {
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const history = {
    version: 1,
    readerFrom: "2024-01-01",
    books: [
      {
        id: "work",
        title: "Alice's Adventures in Wonderland",
        author: "Lewis Carroll",
        cover: null,
        goodreads: {
          shelf: "fiction",
          rating: null,
          dateRead: null,
          review: "",
        },
        kindle: {
          days: [],
          sent: [],
          marks: [
            {
              date: "2021-01-01",
              location: 12,
              note: "My first note",
              text: "Alice was beginning to get very tired of sitting by her sister on the bank",
            },
            ...(extra
              ? [{ date: "2021-01-01", location: 45, note: "", text: "waistcoat-pocket" }]
              : []),
          ],
        },
        libby: [
          {
            format: "ebook",
            borrowed: ["2025-01-01"],
            started: "2025-01-01",
            minutes: 15,
            pickups: 2,
            position: 0.99,
            activity: "read",
            marks: [
              {
                date: "2025-01-01",
                text: "Alice was beginning to get very tired of sitting by her sister on the bank",
                note: "A note",
                color: "#FFB",
                chapter: "1",
                kind: "highlight",
              },
            ],
          },
        ],
      },
    ],
  };
  await page.getByLabel("Import history").setInputFiles({
    name: "History.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(history)),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
test("matches an existing book and keeps earlier ink independent", async ({ page, localBook }) => {
  expect(localBook.id).toBeTruthy();
  await addHistory(page);
  await page.getByRole("link", { name: "Highlights", exact: true }).click();
  await page.getByRole("button", { name: "Passages", exact: true }).click();
  await expect(page.getByRole("button", { name: /Open at:/ })).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Libby");
  await expect(page.getByRole("article").locator("[data-note]")).toHaveText("A note");
  await page
    .getByRole("button", { name: /Open at:/ })
    .first()
    .click();
  const mark = page.locator('mark[data-highlight-id^="earlier-"]:visible').first();
  await expect(mark).toBeVisible();
  const icon = page.getByRole("button", { name: /Highlight history from Libby/ }).first();
  await icon.tap();
  await expect(page.getByText("My first note", { exact: true })).toBeVisible();
  await expect(page.getByText("A note", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await mark.tap();
  await page.getByRole("button", { name: "Highlight in green" }).tap();
  await expect(page.locator('mark[data-color="green"]').first()).toBeVisible();
  await expect(mark).toHaveCount(0);
  await expect(icon).toBeVisible();
  await page.reload();
  await expect(page.locator('mark[data-color="green"]').first()).toBeVisible();
  await expect(icon).toBeVisible();
  await page.goto("/highlights?view=passages");
  await expect(page.getByRole("button", { name: "Highlight history", exact: true })).toHaveCount(1);
  await expect(page.getByRole("article")).toHaveCount(1);
});
test("finds earlier highlights on a new import", async ({ page }) => {
  await page.goto("/journal");
  await addHistory(page, true);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    chooseFirstBook(page).click(),
  ]);
  await chooser.setFiles(SAMPLE_EPUB_PATH);
  const dialog = await waitForArrival(page);
  await expect(dialog.getByText("1 highlight found")).toBeVisible();
  await dialog.getByText("1 highlight found").click();
  await page.getByRole("button", { name: /Choose match/ }).click();
  await page.locator("button:has(mark)").first().click();
  await expect(page.getByRole("button", { name: /Change match/ })).toBeVisible();
  await page.getByRole("button", { name: /Change match/ }).click();
  await page.getByText("Leave unmatched", { exact: true }).click();
  await expect(page.getByRole("button", { name: /Choose match/ })).toBeVisible();
  await page.getByText("Hide earlier highlights", { exact: true }).click();
  await dialog.getByText("1 highlight found").click();
  await expect(page.getByText("Show earlier highlights", { exact: true })).toBeVisible();
  await page.getByText("Unlink this edition", { exact: true }).click();
  await page.getByText("Unlink edition", { exact: true }).click();
  await expect(dialog.getByText("1 highlight found")).toHaveCount(0);
});
