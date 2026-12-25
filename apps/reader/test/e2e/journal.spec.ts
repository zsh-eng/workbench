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

test("Kindle selections remain searchable without invented dates or Reader colours", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await link("Journal").click();
  const sources = page.getByLabel("Sources", { exact: true });
  await sources.selectOption("manage");
  const text =
    "A little path through the woods can take you back to the shore.";
  const kindle = {
    sent: ["2020-01-01"],
    marks: [{ text, location: 58, date: null, note: "Follow the creek" }],
    days: [],
  };
  const libby = [
    {
      format: "ebook",
      borrowed: ["2022-05-06"],
      started: null,
      minutes: 0,
      pickups: 0,
      position: null,
      activity: "unknown",
      marks: [
        {
          date: "2022-05-06",
          text: "little path through the woods can take you back to the shore.",
          note: "",
          chapter: "1",
          kind: "highlight",
          color: "#FFB",
        },
      ],
    },
  ];
  await page.getByLabel("Import history").setInputFiles({
    name: "History.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        version: 1,
        books: [
          {
            id: "path",
            title: "Path",
            author: "A",
            cover: null,
            libby,
            kindle,
          },
        ],
      }),
    ),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await sources.selectOption("Kindle");
  await expect(page.getByText("No Kindle dates yet")).toBeVisible();
  await button("Books").click();
  await page.locator(".jr-item").click();
  await expect(page.locator(".jr-detail")).toContainText("Sent to Kindle");
  await button("Kindle").click();
  await expect(page.locator(".jr-passage")).toContainText("Loc. 58");
  expect(
    await page.locator(".jr-passage").evaluate((el) => {
      const rule = document.createElement("span");
      rule.style.borderColor = "var(--border)";
      el.append(rule);
      const neutral = getComputedStyle(rule).borderLeftColor;
      rule.remove();
      return getComputedStyle(el).borderLeftColor === neutral;
    }),
  ).toBe(true);
  await button("Journal").click();
  await link("Highlights").click();
  const origin = page.getByLabel("Passage source");
  await origin.selectOption("Kindle");
  await button("Recent").click();
  await expect(page.getByText("Undated", { exact: true })).toBeVisible();
  await expect(page.getByText("Follow the creek")).toBeVisible();
  await expect(page.getByLabel("Filter Reader colours")).toHaveCount(0);
  await origin.selectOption("Marked twice");
  await expect(page.locator("article mark")).toHaveCount(2);
  await expect(page.getByRole("article")).toContainText("Follow the creek");
  await button("Search").click();
  await page.getByLabel("Search highlights").fill("unrelated");
  await expect(page.getByText("No matching pairs.")).toBeVisible();
});

test("book details keep Kindle time separate and show only the observed Libby days", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const mark = (date: string, position: number) => ({
    date,
    position,
    text: "Passage",
    note: "",
    chapter: "",
    kind: "highlight",
    color: "",
  });
  const libby = [
    {
      format: "ebook",
      borrowed: ["2022-01-01"],
      started: "2022-01-01",
      minutes: 45,
      pickups: 5,
      position: 0.99,
      activity: "read",
      marks: [
        mark("2022-01-04", 0.9),
        mark("2022-01-01", 0),
        mark("2022-01-01", 0.25),
      ],
    },
  ];
  const kindle = {
    marks: [],
    sent: [],
    days: [],
    timers: [
      { milliseconds: 7200000, words: 36000, lastPositionDate: "2023-01-07" },
    ],
    lookups: 12,
  };
  const book = {
    id: "time",
    title: "My novella",
    author: "An author",
    libby,
    kindle,
    cover: null,
    recalledFinish: true,
  };
  await page.getByLabel("Import history").setInputFiles({
    name: "History.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, books: [book] })),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Books", exact: true }).click();
  await page.locator(".jr-item").filter({ hasText: "My novella" }).click();
  const detail = page.locator(".jr-detail");
  await expect(detail).toContainText("2h");
  await expect(detail).toContainText("300 wpm");
  await expect(detail).toContainText("Position saved 7 Jan 2023");
  await expect(detail).toContainText("12 Kindle dictionary lookups");
  await expect(detail).toContainText("Date unknown");
  const plot = page.getByRole("slider", { name: "Marked day" });
  await expect(plot).toHaveAttribute("aria-valuemax", "2");
  await expect(plot).toHaveAttribute("aria-valuetext", "4 Jan 2022 · 90%");
  await page.getByRole("button", { name: "Earlier marked day" }).tap();
  await expect(plot).toHaveAttribute("aria-valuetext", "1 Jan 2022 · 0%–25%");
  await plot.press("ArrowRight");
  await expect(plot).toHaveAttribute("aria-valuenow", "2");
  await plot.tap({ position: { x: 1, y: 30 } });
  await expect(plot).toHaveAttribute("aria-valuenow", "1");
});
