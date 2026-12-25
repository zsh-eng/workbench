import { expect, test } from "./helpers/fixtures";
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
test("library imports stay searchable and copyable outside the EPUB library", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const history = {
    version: 1,
    readerFrom: "2024-01-01",
    books: [
      {
        id: "work",
        title: "Island",
        author: "Author",
        cover: null,
        goodreads: {
          shelf: "fiction",
          rating: null,
          dateRead: null,
          review: "",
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
                text: "A short extract",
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
  await page.reload();
  await page.getByLabel("Sources", { exact: true }).selectOption("Libby");
  await expect(page.getByText("No matches in this view.")).toBeVisible();
  await page.getByRole("button", { name: "Books", exact: true }).click();
  await page.getByLabel("Reading status").selectOption("gr:fiction");
  await expect(page.locator(".jr-item")).toHaveCount(1);
  await page.getByRole("link", { name: "Highlights", exact: true }).click();
  await page.getByLabel("Passage source").selectOption("Libby");
  const search = page.getByRole("button", { name: "Search", exact: true });
  await expect(search).toHaveCount(1);
  await search.click();
  await page.getByLabel("Search highlights").fill("extract");
  const row = page.getByRole("article");
  await expect(row).toContainText("A short extract");
  await expect(row).toContainText("A note");
  await expect(row.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Open at:|Open Island/ }),
  ).toHaveCount(0);
});
