import { expect, test } from "@playwright/test";
import { addText, article, eventually, phone, signUp, TITLE } from "./phone";

test.beforeEach(async ({ context }) => {
  await signUp(context);
});

// Runs in both `dev` (Chromium) and `webkit` (Safari/WebKit engine), so both
// live selection capture and WebKit's `hanging-punctuation` layout are verified.
test("adjusted selection acts on the new passage for highlight, copy, note, and H, and opening quotes do not hang", async ({
  page,
  context,
  browserName,
}) => {
  const quoteArticle = article("https://example.com/adjusted-selection", {
    title: "Adjusted selection and quotes",
  });
  await phone(context.request).push(quoteArticle.records);
  await addText(
    context.request,
    quoteArticle,
    [
      `<p>\u201cSpotify users like Spotify, according to Spotify\u201d is the opposite of an earth-shattering revelation. (The more appropriate word would be: <em>marketing</em>.) So, why did this finding lodge itself inside my head for a week?</p>`,
      `<p>First sentence in the second paragraph. Second sentence extends the thought cleanly across words.</p>`,
      `<p>Third paragraph gives room for a phone note and a keyboard shortcut test.</p>`,
    ].join(""),
  );

  await page.goto("/library");
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(1);
  await page
    .locator(TITLE, { hasText: "Adjusted selection and quotes" })
    .click();
  await expect(page.locator(".prose")).toContainText("Third paragraph");

  // Opening quotation marks sit flush with the paragraph, not hanging outside it.
  const quoteAlignment = await page.evaluate(() => {
    const prose = document.querySelector<HTMLElement>(".prose")!;
    const p = prose.querySelector("p")!;
    const text = p.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 1);
    const quoteRect = range.getBoundingClientRect();
    const pRect = p.getBoundingClientRect();
    return {
      hangingPunctuation: getComputedStyle(prose).getPropertyValue(
        "hanging-punctuation",
      ),
      quoteLeft: quoteRect.left,
      paragraphLeft: pRect.left,
    };
  });
  if (browserName === "webkit") {
    expect(quoteAlignment.hangingPunctuation).toBe("none");
  } else {
    expect(quoteAlignment.hangingPunctuation).not.toContain("first");
  }
  expect(quoteAlignment.quoteLeft).toBeGreaterThanOrEqual(
    quoteAlignment.paragraphLeft - 0.5,
  );

  // Stub clipboard.writeText to observe Copy synchronously in both engines.
  await page.evaluate(() => {
    const copies: string[] = [];
    Object.assign(window, { __copies: copies });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copies.push(value);
        },
      },
    });
  });

  const selectInParagraph = (
    paragraphIndex: number,
    start: number,
    end: number,
  ) =>
    page.evaluate(
      ({ paragraphIndex, start, end }) => {
        const text =
          document.querySelectorAll(".prose p")[paragraphIndex]!.firstChild!;
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, end);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        return range.toString();
      },
      { paragraphIndex, start, end },
    );

  // 1. Desktop: select initial passage, wait for bar, adjust selection, immediately click Copy.
  await selectInParagraph(1, 0, "First sentence".length);
  await expect(
    page.getByRole("button", { name: "Highlight sage" }),
  ).toBeVisible();
  const adjustedCopy = await selectInParagraph(
    1,
    0,
    "First sentence in the second paragraph.".length,
  );
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await eventually(() =>
    page.evaluate(() => (window as unknown as { __copies: string[] }).__copies),
  ).toEqual([adjustedCopy]);

  // 2. Desktop: adjust selection again and immediately click Highlight sage, even if
  //    pointerup collapses the selection before click fires.
  const adjustedHighlight = await selectInParagraph(
    1,
    "First sentence in the second paragraph. ".length,
    "First sentence in the second paragraph. Second sentence extends".length,
  );
  await page.evaluate(() =>
    document.addEventListener(
      "pointerup",
      () => getSelection()!.removeAllRanges(),
      { capture: true, once: true },
    ),
  );
  await page.getByRole("button", { name: "Highlight sage" }).click();

  const annotations = phone(context.request, "arctic-annotations");
  await eventually(async () => (await annotations.records()).size).toBe(1);
  const firstSaved = JSON.parse(
    [...(await annotations.records()).values()][0]!.value,
  );
  expect(firstSaved.quote.exact).toBe(adjustedHighlight);
  expect(firstSaved.colour).toBe("sage");

  // 3. Desktop: select initial text, adjust it, immediately press H -> highlights adjusted text.
  await selectInParagraph(2, 0, "Third".length);
  await expect(
    page.getByRole("button", { name: "Highlight yellow" }),
  ).toBeVisible();
  const adjustedKeyboard = await selectInParagraph(
    2,
    0,
    "Third paragraph gives room".length,
  );
  await page.keyboard.press("h");
  await eventually(async () => (await annotations.records()).size).toBe(2);
  const savedQuotes = [...(await annotations.records()).values()].map(
    (record) => JSON.parse(record.value).quote.exact,
  );
  expect(savedQuotes).toContain(adjustedKeyboard);

  // 4. Phone: select initial text, open island, adjust selection, immediately tap Note ->
  //    note quote strip shows the adjusted passage.
  await page.setViewportSize({ width: 390, height: 844 });
  await selectInParagraph(0, 1, "Spotify users".length + 1);
  const island = page.locator(".arctic-island");
  await expect(island).toBeVisible();
  const adjustedNote = await selectInParagraph(
    0,
    1,
    "Spotify users like Spotify".length + 1,
  );
  await island.getByRole("button", { name: "Note", exact: true }).click();
  await expect(island.locator(".arctic-island-quote-text")).toHaveText(
    adjustedNote,
  );
});

test("a missing touch release never blocks later highlights on the shelf", async ({
  page,
  context,
}) => {
  const post = article("https://example.org/the-garden", {
    title: "The garden",
  });
  await phone(context.request).push(post.records);
  const lines = [
    "Gardeners save the first seeds.",
    "Autumn comes early in the valley.",
    "Frost collects on the leaves.",
  ];
  await addText(
    context.request,
    post,
    lines.map((line) => "<p>" + line + "</p>").join(""),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?article=" + post.id);
  const text = page.locator(".study-sheet .prose p");
  const bar = page.locator(".arctic-island");
  for (const [i, colour] of ["sage", "rose", "blue"].entries()) {
    const p = text.nth(i);
    // A native text selection can take over a touch. Its pointerup and
    // pointercancel are deliberately absent. Subsequent touches have new ids.
    if (i === 1)
      await p.dispatchEvent("pointerdown", {
        pointerType: "touch",
        isPrimary: true,
        pointerId: 17,
        buttons: 1,
      });
    await p.evaluate((el) => {
      const selection = getSelection()!;
      selection.selectAllChildren(el);
    });
    await expect(bar).toBeVisible({ timeout: 1800 });
    await bar.getByRole("button", { name: "Highlight " + colour }).click();
    await expect(bar).toBeHidden();
  }
  await eventually(async () =>
    [...(await phone(context.request, "arctic-annotations").records()).values()]
      .map((record) => JSON.parse(record.value).quote.exact)
      .sort(),
  ).toEqual([...lines].sort());
});
