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
  await expect(page.getByRole("button", { name: /Open at:|Open Island/ })).toHaveCount(0);
});

test("Kindle selections remain searchable without invented dates or Reader colours", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await link("Journal").click();
  const sources = page.getByLabel("Sources", { exact: true });
  await sources.selectOption("manage");
  const text = "A little path through the woods can take you back to the shore.";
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
  await page.locator(".jr-all").click();
  await button("Kindle").click();
  await expect(button("Kindle")).toHaveAttribute("aria-pressed", "true");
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
  await button("Book").click();
  await button("Journal").click();
  await link("Highlights").click();
  const origin = page.getByLabel("Passage source");
  await origin.selectOption("Kindle");
  await button("Recent").click();
  await expect(page.getByText("Undated", { exact: true })).toBeVisible();
  await expect(page.getByText("Follow the creek")).toBeVisible();
  await expect(page.getByLabel("Filter Reader colours")).toHaveCount(0);
  await origin.selectOption({ label: "Compare highlights" });
  await expect(page.locator("article mark")).toHaveCount(2);
  await expect(page.getByRole("article")).toContainText("Follow the creek");
  await button("Search").click();
  await page.getByLabel("Search highlights").fill("unrelated");
  await expect(page.getByText("No highlights match your search.")).toBeVisible();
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
      marks: [mark("2022-01-04", 0.9), mark("2022-01-01", 0), mark("2022-01-01", 0.25)],
    },
  ];
  const kindle = {
    marks: [],
    sent: [],
    days: [],
    timers: [{ milliseconds: 7200000, words: 36000, lastPositionDate: "2023-01-07" }],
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

test("month jump, cover viewer, reviews and undated excerpts retain their place", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const cover = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 150;
    canvas.getContext("2d")!.fillRect(0, 0, 100, 150);
    return canvas.toDataURL();
  });
  const books = Array.from({ length: 12 }, (_, i) => ({
    id: "private-title-" + i,
    title: "Novel " + i,
    author: "A",
    cover,
    libby: [],
    goodreads: {
      shelf: "read",
      rating: 4,
      review: "My thoughts " + i,
      dateRead: i === 11 ? "2020-05-04" : "2021-01-" + String(30 - i),
    },
    kindle:
      i === 11
        ? {
            days: [],
            sent: [],
            marks: ["2020-05-04", null].map((date) => ({
              text: date ? "Dated passage" : "Undated passage",
              date,
              location: null,
              note: "",
            })),
          }
        : undefined,
  }));
  await page.getByLabel("Import history").setInputFiles({
    name: "test.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, books })),
  });
  await page.getByRole("button", { name: /^Calendar,/ }).click();
  await page.getByLabel("Month", { exact: true }).selectOption({ label: "May 2020" });
  await expect(button("2020-05-04")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(button("2020-05-04")).toHaveAttribute("aria-pressed", "true");
  await button("View May 2020 in Journal").tap();
  await expect(button("Calendar, May 2020")).toBeVisible();
  await button("View Novel 11").tap();
  await button("Enlarge cover of Novel 11").tap();
  await expect(page.getByRole("dialog", { name: "Novel 11" })).toBeVisible();
  await button("Close").tap();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(".jr-day").filter({ hasText: "Undated" }).getByRole("button").tap();
  await expect(page.locator(".jr-passage")).toHaveText(/Undated passage/);
  await expect(page).toHaveURL(/book=novel-11-.*passages=undated/);
  await page.reload();
  await expect(page.locator(".jr-passage")).toHaveText(/Undated passage/);
  await button("Book").tap();
  await button("Journal").tap();
  await expect(button("Calendar, May 2020")).toBeVisible();
  const stream = page.locator(".jr-stream");
  await stream.evaluate((node) => (node.scrollTop = 0));
  await expect(button("Calendar, January 2021")).toBeVisible();
  await stream.evaluate((node) => (node.scrollTop = node.scrollHeight));
  await expect(button("Calendar, May 2020")).toBeVisible();
  await button("Reviews").tap();
  const rail = page.locator(".jr-strip");
  await rail.dispatchEvent("pointerdown");
  await rail.evaluate((node) => (node.scrollLeft = node.scrollWidth));
  await expect(button("Review of Novel 11")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".jr-slides article").last()).toBeInViewport({ ratio: 0.95 });
  await button("Previous review").tap();
  await expect(button("Review of Novel 10")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/review=novel-10-/);
  await page.reload();
  await expect(button("Review of Novel 10")).toHaveAttribute("aria-pressed", "true");
  await button("Journal").tap();
  await page.getByRole("link", { name: "Highlights", exact: true }).click();
  await button("Books").click();
  await page.locator("[data-book]").filter({ hasText: "Novel 11" }).click();
  await expect(page.getByText("Dated passage", { exact: true }).first()).toBeVisible();
  expect(page.url()).not.toContain("private-title");
  await expect(page).toHaveURL(/book=novel-11-/);
  await page.reload();
  await expect(page.getByText("Dated passage", { exact: true }).first()).toBeVisible();
});

test.describe("desktop Journal", () => {
  test.use({ viewport: { width: 1120, height: 720 }, isMobile: false, hasTouch: false });
  test("one sticky month, stable tabs and past years from imported history", async ({
    page,
    localBook,
  }) => {
    expect(localBook.id).toBeTruthy();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.getByRole("link", { name: "Journal", exact: true }).click();
    const sources = page.getByLabel("Sources", { exact: true });
    await sources.selectOption("manage");
    const year = new Date().getFullYear() - 2;
    const books = Array.from({ length: 15 }, (_, i) => ({
      id: String(i),
      title: "Volume " + i,
      author: "Writer",
      cover: null,
      libby: [],
      goodreads: {
        shelf: "read",
        review: "",
        rating: 4,
        dateRead: i ? year + "-09-15" : year - 1 + "-11-22",
      },
      ...(i === 1
        ? { kindle: { sent: [], days: [{ date: year + "-09-15", minutes: 45 }], marks: [] } }
        : {}),
    }));
    await page.getByLabel("Import history").setInputFiles({
      name: "History.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, books })),
    });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await sources.selectOption("Goodreads");
    const months = page.locator(".jr-stream section");
    await expect(months).toHaveCount(1);
    await expect(months).toHaveAttribute("aria-label", "September " + year);
    const tabs = page.getByRole("group", { name: "Journal view" });
    const initial = await tabs.boundingBox();
    const node = await tabs.elementHandle();
    await page.evaluate(() => {
      document.body.focus();
      window.scrollTo(0, 700);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
    await expect(page.locator(".jr-monthbar")).toBeInViewport();
    await page.locator(".jr-row").first().focus();
    await page.keyboard.press("ArrowLeft");
    await expect(months).toHaveAttribute("aria-label", "November " + (year - 1));
    await expect(page).toHaveURL(new RegExp("month=" + (year - 1) + "-11"));
    await expect(button("Previous active month")).toBeDisabled();
    await button("Next active month").click();
    await expect(months).toHaveAttribute("aria-label", "September " + year);
    await sources.selectOption("All sources");
    for (const tab of ["Books", "Timeline", "Statistics"]) {
      await button(tab).click();
      await expect(button(tab)).toHaveAttribute("aria-pressed", "true");
      expect(await tabs.boundingBox()).toEqual(initial);
      expect(await node?.evaluate((el) => el.isConnected)).toBe(true);
    }
    await button("Year").click();
    for (let i = 0; i < 3; i++) await button("Earlier").click();
    await expect(page.locator("dl dd")).toHaveText(["45 min", "1", "1", "14"]);
    await sources.selectOption("Goodreads");
    await expect(page.locator("dl dd")).toHaveText(["—", "—", "0", "14"]);
    await button("Earlier").click();
    await expect(page.locator("dl dd").last()).toHaveText("1");
    await sources.selectOption("Kindle");
    await button("Later").click();
    await expect(page.locator("dl dd")).toHaveText(["45 min", "1", "1", "0"]);
    await page.reload();
    await expect(page.locator("dl dd")).toHaveText(["45 min", "1", "1", "0"]);
  });
});

test("Play Books shows dated pages and keeps bookmarks outside Highlights", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  const sources = page.getByLabel("Sources", { exact: true });
  await sources.selectOption("manage");
  const playBooks = {
    titles: ["Private upload title"],
    marks: [
      { kind: "highlight", date: "2021-03-14", text: "Looking out to sea", note: "Salt", page: 6 },
      { kind: "bookmark", date: "2021-03-17", text: "", note: "", page: 21 },
    ],
  };
  await page.getByLabel("Import history").setInputFiles({
    name: "History.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        version: 1,
        books: [
          { id: "play", title: "Coast", author: "Writer", libby: [], cover: null, playBooks },
        ],
      }),
    ),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await sources.selectOption("Play Books");
  await expect(page).toHaveURL(/source=play-books/);
  await page.reload();
  await expect(sources).toHaveValue("Play Books");
  await page.locator(".jr-stream").getByText("Coast", { exact: true }).first().click();
  const plot = page.getByRole("region", { name: "Play Books page positions" });
  await expect(plot).toContainText("p. 21");
  await plot.getByLabel("Earlier marked day").click();
  await expect(plot).toContainText("p. 6");
  await page.goto("/reading-sessions?source=play-books&period=all");
  await expect(page.getByText("Days with marks")).toBeVisible();
  await page.getByRole("link", { name: "Highlights", exact: true }).click();
  await page.getByLabel("Passage source").selectOption("Play Books");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Looking out to sea");
  await expect(page.getByRole("article")).toContainText("Salt");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text;
        },
      },
    });
  });
  await page.getByRole("article").getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-copied",
    "“Looking out to sea”\n\nSalt\n\nCoast, Writer",
  );
});

test("undated Goodreads rereads survive a phone import without creating timeline dates", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  await page.goto("/journal");
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const book = {
    id: "past",
    title: "A much earlier read",
    author: "Author",
    cover: null,
    libby: [],
    goodreads: { shelf: "read", readCount: 3, dateRead: null, rating: null, review: "" },
  };
  await page.getByLabel("Import history").setInputFiles({
    name: "history.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ version: 1, books: [book], goodreadsThrough: "2025-01-01" }),
    ),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/journal?view=books");
  const row = page.locator(".jr-item").filter({ hasText: book.title });
  await expect(row).toContainText("Read 3 times");
  await row.tap();
  await expect(page.locator(".jr-detail")).toContainText("Undated");
  await page.goto("/reading-sessions?source=goodreads&period=all");
  await expect(page.getByText("2 rereads", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Book finished", { exact: true })).toBeVisible();
});

test("print loans and Readest marks stay distinct across views", async ({ page, localBook }) => {
  expect(localBook.id).toBeTruthy();
  await page.goto("/journal");
  const sources = page.getByLabel("Sources", { exact: true });
  await sources.selectOption("manage");
  const mark = {
    date: "2021-06-01",
    placedAt: 1622548800000,
    chapter: "At sea",
    page: 17,
    kind: "highlight",
    text: "Ocean",
    note: "Tides",
  };
  const book = {
    id: "work",
    title: "Seasons",
    author: "Writer",
    libby: [],
    cover: null,
    readest: { marks: [mark, { ...mark, kind: "bookmark", text: "", note: "" }] },
    nlb: [{ borrowed: "2020-03-10", returned: "2020-04-04" }],
  };
  await page.getByLabel("Import history").setInputFiles({
    name: "books.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, books: [book] })),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await sources.selectOption("NLB");
  await expect(page.locator(".jr-stream")).toContainText("Returned");
  await page.locator(".jr-row").first().tap();
  await expect(page.locator(".jr-detail")).toContainText("NLB · Borrowed in print");
  await expect(page.locator(".jr-detail")).toContainText("Readest · Marked pages");
  await page.goto("/reading-sessions?source=nlb");
  await expect(page.locator("dl dd")).toHaveText(["1", "1", "1"]);
  await sources.selectOption("Readest");
  await page.goto("/reading-sessions?source=readest&period=all");
  await expect(page.locator("dl dd")).toHaveText(["1", "1", "1", "1"]);
  await page.getByRole("link", { name: "Highlights", exact: true }).click();
  await page.getByLabel("Passage source").selectOption("Readest");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Ocean");
  await expect(page.getByRole("article")).toContainText("Tides");
});

test("older months and deep highlight rows stay reachable across tab switches", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  const tab = (name: string) => page.getByRole("link", { name, exact: true }).tap();
  await tab("Journal");
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const books = Array.from({ length: 38 }, (_, i) => {
    const date = new Date(Date.UTC(2019, i, 8)).toISOString().slice(0, 10);
    return {
      id: "book-" + i,
      title: "Volume " + i,
      author: "Writer",
      cover: null,
      libby: [],
      kindle: {
        days: [],
        sent: [],
        marks: [{ date, text: "A line from volume " + i, note: "", location: null }],
      },
    };
  });
  await page.getByLabel("Import history").setInputFiles({
    name: "history.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, books })),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tab("Highlights");
  await expect(page.locator("[data-book]")).toHaveCount(38);
  const deep = page.locator("[data-book]").nth(32);
  await deep.scrollIntoViewIfNeeded();
  const y = await deep.evaluate((el) => el.getBoundingClientRect().top);
  await deep.tap();
  await expect(page).toHaveURL(/book=volume-/);
  await page.goBack();
  await expect(deep).toBeFocused();
  expect(await deep.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(y, 0);
  await tab("Journal");
  await page.getByRole("button", { name: /^Calendar,/ }).tap();
  await page.getByLabel("Month", { exact: true }).selectOption({ label: "January 2019" });
  await page.getByRole("button", { name: "View January 2019 in Journal" }).tap();
  await expect(page.getByRole("button", { name: "Calendar, January 2019" })).toBeVisible();
  await expect(page.locator(".jr-row").last()).toBeInViewport();
});

test("Highlights and Journal keep their titles, views and sources aligned", async ({ page }) => {
  const visit = (name: string) => page.getByRole("link", { name, exact: true }).tap();
  await page.goto("/journal");
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const books = [
    {
      id: "sample",
      title: "A sample",
      author: "Writer",
      cover: null,
      libby: [],
      kindle: {
        days: [],
        sent: [],
        marks: [{ date: "2024-12-01", text: "A page", note: "", location: 7 }],
      },
    },
  ];
  await page.getByLabel("Import history").setInputFiles({
    name: "sample.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, books })),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const measure = async (place: string, source: string) => {
    const views = page.getByRole("group", { name: place + " view" });
    await expect(views).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const titles = page.getByRole("navigation", { name: "Places" });
    const box = await views.boundingBox();
    expect(box!.x).toBeCloseTo((await titles.boundingBox())!.x, 0);
    const buttons = views.getByRole("button");
    await expect(buttons).toHaveCount(3);
    expect(
      await buttons.evaluateAll((items) =>
        items.every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
    ).toBe(true);
    return [
      box,
      await page.getByLabel(source, { exact: true }).boundingBox(),
      await titles.boundingBox(),
    ];
  };
  for (const width of [320, 390, 820, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await visit("Highlights");
    const highlights = await measure("Highlights", "Passage source");
    await visit("Journal");
    expect(await measure("Journal", "Sources")).toEqual(highlights);
  }
});

for (const width of [390, 1280]) {
  test(`a DNF stays in Books and leaves the monthly spread and rows at ${width}px`, async ({
    page,
    localBook,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const id = localBook.id;
    const setStatus = async (status: "reading" | "dnf") => {
      await page.evaluate(
        async ({ id, status }) => {
          const { syncV2Db } = await import("/src/lib/sync-v2/db.ts" as string);
          const timestamp = new Date(2025, 3, status === "reading" ? 5 : 8, 12).getTime();
          await syncV2Db.readingState.put({
            id: status,
            bookId: id,
            status,
            timestamp,
            createdAt: timestamp,
            isDeleted: false,
          });
        },
        { id, status },
      );
    };
    await setStatus("reading");
    await page.goto("/journal");
    const month = page.locator(".jr-timeline");
    await expect(month.locator(".jr-row").filter({ hasText: "Alice" })).toHaveCount(1);
    await expect(month.getByRole("button", { name: /View Alice/ })).toHaveCount(1);
    await setStatus("dnf");
    await page.reload();
    await expect(month).toBeVisible();
    await expect(month.locator(".jr-row").filter({ hasText: "Alice" })).toHaveCount(0);
    await expect(month.getByRole("button", { name: /View Alice/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Books", exact: true }).click();
    await expect(page.locator(".jr-item").filter({ hasText: "Alice" })).toContainText("DNF");
  });
}
