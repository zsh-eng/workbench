import { test } from "./helpers/profile-test";
import {
  nextSpread,
  expect,
  waitForArrival,
  chooseFirstBook,
  SAMPLE_EPUB_PATH,
} from "./helpers/fixtures";
import type { Page } from "@playwright/test";
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
async function addHistory(page: Page, extra = false, quotes: string[] = []) {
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
            ...quotes.map((text) => ({ text, note: "", location: null, date: "2022-03-21" })),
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
  const icons = page.getByRole("button", { name: "Highlight history", exact: true }).locator("img");
  await expect(icons).toHaveCount(2);
  const [a, b] = await icons.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().toJSON()),
  );
  expect(a.right).toBeLessThan(b.left);
  expect(a.top).toBe(b.top);
  await expect(page.getByRole("article").locator("[data-note]")).toHaveText("A note");
  await page
    .getByRole("button", { name: /Open at:/ })
    .first()
    .click();
  const mark = page.locator('mark[data-highlight-id^="earlier-"]:visible').first();
  await expect(mark).toBeVisible();
  const icon = page.getByRole("button", { name: /Highlight history from Libby/ }).first();
  await expect(icon.locator("img")).toHaveCount(1);
  await expect(icon.locator("img")).toHaveAttribute("alt", "Libby");
  await expect(icon.locator("img")).toHaveCSS("filter", "grayscale(1)");
  await icon.tap();
  await expect(page.getByRole("dialog", { name: "Highlight history" })).toBeVisible();
  await expect(page.locator(".earlier-margin button[data-active] img").first()).toHaveCSS(
    "filter",
    "none",
  );
  const sheet = page.getByRole("dialog", { name: "Highlight history" });
  await expect(sheet.getByText("Highlight history", { exact: true })).toHaveCount(1);
  await expect(sheet.locator("blockquote")).toHaveCSS("font-size", "16px");
  await expect(page.getByText("My first note", { exact: true })).toBeVisible();
  await expect(page.getByText("A note", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await mark.tap();
  await expect(icon.locator("img")).toHaveCSS("filter", "none");
  const tools = page.locator('[data-notes-island="tools"][data-notes-island-dock="bottom"]');
  await expect(tools.getByRole("button", { name: "Add note" })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Copy text" })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Highlight history" })).toHaveCount(0);
  const bar = tools.locator("[data-selection-tools]").first();
  await expect.poll(async () => (await bar.boundingBox())?.y).toBeGreaterThan(740);
  const palette = await bar.boundingBox();
  expect(palette!.x).toBeGreaterThan(0);
  expect(palette!.x + palette!.width).toBeLessThan(page.viewportSize()!.width);
  expect(palette!.height).toBeLessThan(60);
  const lines = await page
    .locator('mark[data-highlight-id^="earlier-"]:visible')
    .evaluateAll((marks) =>
      marks.flatMap((mark) =>
        Array.from(mark.getClientRects(), (r) => ({ top: r.top, bottom: r.bottom })),
      ),
    );
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) {
    expect(line.bottom <= palette!.y || line.top >= palette!.y + palette!.height).toBe(true);
  }
  await icon.tap();
  await expect(page.getByRole("dialog", { name: "Highlight history" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await mark.tap();
  const source = icon.locator("img");
  await expect(source).toHaveCSS("filter", "none");
  const original = await source.elementHandle();
  await page.getByRole("button", { name: "Highlight with green" }).tap();
  await expect(page.locator('mark[data-color="green"]').first()).toBeVisible();
  await expect(mark).toHaveCount(0);
  await expect(source).toHaveCSS("filter", "grayscale(1)");
  // A remounted image would flash blank and skip the fade.
  expect(await source.evaluate((image, previous) => image === previous, original)).toBe(true);
  await expect(icon).toBeVisible();
  await page.reload();
  await expect(page.locator('mark[data-color="green"]').first()).toBeVisible();
  await expect(icon).toBeVisible();
  await page.goto("/highlights?view=passages");
  await expect(page.getByRole("button", { name: "Highlight history", exact: true })).toHaveCount(1);
  await expect(page.getByRole("article")).toHaveCount(1);
});
test("the imported passage uses the phone toolbar without changing pages or overwriting notes", async ({
  page,
  localBook,
}) => {
  expect(localBook.id).toBeTruthy();
  await addHistory(page);
  await page.goto("/highlights?view=passages");
  await page
    .getByRole("button", { name: /Open at:/ })
    .first()
    .tap();
  const mark = page.locator('mark[data-highlight-id^="earlier-"]:visible').first();
  await mark.tap();
  const bar = page.locator('[data-notes-island="tools"]');
  await expect(bar).toBeVisible();
  // A jump can render before the preceding chapters are counted. Compare
  // the actual visible page, since the global number can settle mid-tap.
  const visiblePage = () =>
    page
      .locator('[data-reader-spread-layer="current"] [data-reader-page-content]')
      .evaluateAll((pages) =>
        pages.map((p) => [
          p.closest("[data-reader-chapter-index]")?.getAttribute("data-reader-chapter-index"),
          p.textContent,
          p.querySelector("mark")?.getAttribute("data-highlight-id"),
        ]),
      );
  const before = await visiblePage();
  expect(before[0]?.[1]).toContain("Alice was beginning");
  await page.touchscreen.tap(370, 391);
  await expect(bar).toHaveCount(0);
  expect(await visiblePage()).toEqual(before);
  await mark.tap();
  await bar.getByRole("button", { name: "Add note" }).tap();
  const input = page.getByRole("textbox", { name: "Write a note" });
  await expect(input).toBeFocused();
  await expect(page.getByTestId("note-quote")).toContainText("Alice was beginning");
  await input.fill("My Reader note");
  await page.getByRole("button", { name: "Save note", exact: true }).tap();
  await expect(input).toBeHidden();
  await page.reload();
  await page.locator("mark[data-highlight-id]:visible").first().tap();
  await expect(page.locator('[data-notes-island="note"]')).toContainText("My Reader note");
  await page
    .getByRole("button", { name: /Highlight history from Libby/ })
    .first()
    .tap();
  const history = page.getByRole("dialog", { name: "Highlight history" });
  await expect(history).toContainText("My first note");
  await expect(history).toContainText("A note");
  await history.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(history).toBeHidden();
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
  await expect(dialog.getByText("1 passage matched · 1 to review")).toBeVisible();
  await dialog.getByText("1 passage matched · 1 to review").click();
  await page.getByRole("button", { name: /Review/ }).click();
  await page.locator("button:has(mark)").first().click();
  await expect(page.getByRole("button", { name: /Change match/ })).toBeVisible();
  await page.getByRole("button", { name: /Change match/ }).click();
  await page.getByText("Remove match", { exact: true }).click();
  await expect(page.getByRole("button", { name: /Review/ })).toBeVisible();
  await page.getByText("Hide earlier highlights", { exact: true }).click();
  await dialog.getByText("1 passage matched · 1 to review").click();
  await expect(page.getByText("Show earlier highlights", { exact: true })).toBeVisible();
  await page.getByText("Unlink this edition", { exact: true }).click();
  await page.getByText("Unlink edition", { exact: true }).click();
  await expect(dialog.getByText("1 passage matched · 1 to review")).toHaveCount(0);
});

test("a spread puts earlier highlights on the two outside edges", async ({ page, localBook }) => {
  expect(localBook.id).toBeTruthy();
  await page.setViewportSize({ width: 1008, height: 640 });
  await addHistory(page, false, [
    "in another moment down went Alice after it",
    "she had plenty of time as she went down",
    "she took down a jar from one of the shelves",
    "how brave they'll all think me at home",
    "I must be getting somewhere near the centre of the earth",
    "she was rather glad there was no one listening",
    "but it was too dark to see anything",
    "I hope they'll remember her saucer of milk",
    "she soon made out that she was in a long low hall",
    "there were doors all round the hall",
    "there was a little three-legged table",
    "the loveliest garden you ever saw",
  ]);
  await page.goto("/highlights?view=passages");
  const short = page.getByRole("article").filter({ hasText: /in another moment down went Alice/i });
  const history = short.getByRole("button", { name: "Highlight history" });
  await expect(history).toBeVisible();
  const openBox = (await short.getByRole("button", { name: /Open at:/ }).boundingBox())!;
  const historyBox = (await history.boundingBox())!;
  expect(historyBox.y - 10).toBeGreaterThanOrEqual(openBox.y + openBox.height);
  await history.tap();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: /Open at: Alice was beginning/ })
    .first()
    .click();
  const spread = page.locator('[data-reader-spread-layer="current"]');
  const buttons = spread.locator(".earlier-margin button");
  await expect(buttons.first()).toBeVisible();
  for (
    let i = 0;
    i < 3 &&
    (await spread.locator("[data-reader-page-slot]:has(.earlier-margin button)").count()) < 2;
    i++
  )
    await nextSpread(page);
  for (const side of [0, 1]) {
    const slot = spread.locator('[data-reader-page-slot="' + side + '"]');
    const button = slot.locator(".earlier-margin button").first();
    await expect(button).toBeVisible();
    const rect = (await slot.boundingBox())!;
    const marker = (await button.boundingBox())!;
    expect(marker.x).toBeGreaterThanOrEqual(-1);
    expect(marker.x + marker.width).toBeLessThanOrEqual(1009);
    if (side === 0) expect(marker.x + marker.width).toBeLessThanOrEqual(rect.x + 1);
    else expect(marker.x).toBeGreaterThanOrEqual(rect.x + rect.width - 1);
  }
  await spread.locator('[data-reader-page-slot="1"] .earlier-margin button').first().tap();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test.describe("source colour with a pointer", () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1008, height: 640 } });
  test("only the active passage reveals its sources", async ({ page, localBook }) => {
    expect(localBook.id).toBeTruthy();
    await addHistory(page, false, ["the trouble of getting up and picking the daisies"]);
    await page.goto("/highlights?view=passages");
    const row = page
      .getByRole("article")
      .filter({ hasText: /Alice was beginning/ })
      .first();
    const rowIcon = row.locator(".earlier-history img").first();
    await expect(rowIcon).toHaveCSS("filter", "grayscale(1)");
    await row.hover();
    await expect(rowIcon).toHaveCSS("filter", "none");
    await row.getByRole("button", { name: /Open at:/ }).click();
    const spread = page.locator('[data-reader-spread-layer="current"]');
    const button = spread.getByRole("button", { name: /Highlight history from Libby/ }).first();
    const icon = button.locator("img").first();
    const mark = spread.locator('mark[data-highlight-id^="earlier-"]').first();
    await page.mouse.move(0, 0);
    await expect(icon).toHaveCSS("filter", "grayscale(1)");
    await mark.hover();
    await expect(icon).toHaveCSS("filter", "none");
    await expect(
      spread
        .getByRole("button", { name: /Highlight history from Kindle/ })
        .first()
        .locator("img")
        .first(),
    ).toHaveCSS("filter", "grayscale(1)");
    await page.mouse.move(0, 0);
    await expect(icon).toHaveCSS("filter", "grayscale(1)");
    await page.keyboard.press("Tab");
    const duration = () =>
      icon.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration));
    await button.focus();
    await expect(icon).toHaveCSS("filter", "none");
    const reveal = await duration();
    expect(reveal).toBeGreaterThan(0);
    await button.blur();
    await expect(icon).toHaveCSS("filter", "grayscale(1)");
    expect(await duration()).toBeGreaterThan(reveal);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await button.focus();
    await expect(icon).toHaveCSS("filter", "none");
    expect(await duration()).toBe(0);
    await mark.click();
    await expect(page.getByRole("button", { name: "Highlight with green" })).toBeVisible();
    await expect(page.locator('[data-notes-island="tools"]')).toHaveCount(0);
  });
});

test("a collection keeps its separate works and reviews a repeated phrase in its own volume", async ({
  page,
}) => {
  const { epubVariant } = await import("./helpers/epub-variants");
  const file = (n: number) => "4269428405154643194_11-h-" + n + ".htm.xhtml";
  const works = ["First Garden", "Second Garden"];
  const quotes = [
    "The afternoon sky went dark before the evening visitors had arrived",
    "She wrote a letter every day until the winter came",
  ];
  const story = (i: number) => (source: string) =>
    source.replace(
      /<body[^>]*>[\s\S]*?<\/body>/,
      "<body><h1>" +
        works[i] +
        "</h1><p>It was nearly noon. " +
        quotes.join(". ") +
        ".</p><p>By the stream is a poppy.</p><p>Over the hill is a poppy.</p></body>",
    );
  const epub = epubVariant({
    name: "gardens",
    title: "Collected Gardens",
    author: "June Brown",
    documents: {
      "OEBPS/toc.ncx": (s) =>
        s.replace(
          /<navMap>[\s\S]*?<\/navMap>/,
          "<navMap>" +
            works
              .map(
                (t, i) =>
                  '<navPoint id="v' +
                  i +
                  '"><navLabel><text>' +
                  t +
                  '</text></navLabel><content src="' +
                  file(i) +
                  '"/></navPoint>',
              )
              .join("") +
            "</navMap>",
        ),
      "OEBPS/toc.xhtml": (s) =>
        s.replace(
          /<ol>[\s\S]*?<\/ol>/,
          "<ol>" +
            works.map((t, i) => '<li><a href="' + file(i) + '">' + t + "</a></li>").join("") +
            "</ol>",
        ),
      ["OEBPS/" + file(0)]: story(0),
      ["OEBPS/" + file(1)]: story(1),
    },
  });
  await page.goto("/journal");
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  await page.getByLabel("Import history").setInputFiles({
    name: "gardens.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        version: 1,
        books: works.map((title, i) => ({
          title,
          id: "volume" + i,
          author: "June Brown",
          cover: null,
          libby: [],
          playBooks: {
            titles: [title],
            marks: [...quotes, "poppy"].map((text) => ({
              kind: "highlight",
              note: "",
              text,
              page: 12 + i,
              date: "2024-03-05",
            })),
          },
        })),
      }),
    ),
  });
  await page.getByRole("link", { name: "Library", exact: true }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    chooseFirstBook(page).click(),
  ]);
  await chooser.setFiles(epub);
  const arrival = await waitForArrival(page);
  await expect(arrival).toContainText("4 passages matched · 2 to review");
  await arrival.getByText("4 passages matched · 2 to review").click();
  const first = page.getByRole("button", { name: /poppy.*First Garden.*Review/ });
  await first.click();
  const sheet = page.getByRole("dialog", { name: "Choose a passage" });
  await expect(sheet.locator("button:has(mark)")).toHaveCount(2);
  await expect(sheet).toContainText("p. 12");
  await sheet.getByText("Skip for now").click();
  await first.click();
  await sheet.locator("button:has(mark)").last().click();
  await expect(page.getByText("5 passages matched · 1 to review").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.goto("/highlights?view=passages");
  const rows = page.getByRole("article").filter({ hasText: "poppy" });
  await expect(rows.getByRole("button", { name: "Review", exact: true })).toHaveCount(1);
  await expect(rows.getByRole("button", { name: /Open at:/ })).toHaveCount(1);
  await rows.getByRole("button", { name: "Review", exact: true }).click();
  await expect(sheet).toContainText("Second Garden");
  await sheet.locator("button:has(mark)").first().click();
  await expect(rows.getByRole("button", { name: /Open at:/ })).toHaveCount(2);
  await page.reload();
  await expect(rows.getByRole("button", { name: /Open at:/ })).toHaveCount(2);
  await expect(rows.getByRole("button", { name: "Review", exact: true })).toHaveCount(0);

  await page.goto("/journal?source=play-books");
  await page.locator(".jr-stream").getByText("First Garden", { exact: true }).first().click();
  await page.locator(".jr-all").click();
  await page.getByRole("link", { name: "Open at: poppy" }).click();
  await expect(page).toHaveURL(/highlight=/);
  const back = page.getByRole("button", { name: "Back to journal" });
  await expect(back).toBeAttached();
  if (!(await page.locator('[data-reader-header="mobile"][data-reader-bar-shown]').count())) {
    await page.touchscreen.tap(195, 422);
  }
  await back.click();
  await expect(page.getByRole("link", { name: "Open at: poppy" })).toBeVisible();
});
