import { expect, test, type Page } from "@playwright/test";
import { addText, article, phone, signUp, paragraphs } from "./phone";

for (const width of [320, 390, 1280]) {
  test(
    "search saved prose and step through an article at " + width,
    async ({ page, context }, info) => {
      await signUp(context);
      const item = article("https://example.com/glass", {
        title: "Glass in winter",
        tags: ["Nature"],
      });
      const other = article("https://example.org/ice", {
        title: "Other stories",
        tags: ["Ice"],
      });
      await phone(context.request).push([...item.records, ...other.records]);
      await addText(
        context.request,
        item,
        paragraphs(24) +
          "<p>The first beam of <em>Amber</em> light crossed the window.</p>" +
          paragraphs(12) +
          "<p>One last beam of amber light.</p>",
      );
      await addText(context.request, other, "<p>A different view.</p>");
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      const input = page.locator(".shelf-find input");
      const rows = page.locator(".shelf-row");
      await expect(rows).toHaveCount(2);
      if (width < 810)
        expect((await input.boundingBox())!.y).toBeGreaterThan(690);
      await page.screenshot({ path: info.outputPath("shelf.png") });
      await input.fill("g");
      await expect(rows).toHaveCount(2);
      await input.fill('"Amber light"');
      await expect(rows).toHaveCount(0);
      await page
        .getByRole("button", { name: "Search inside all articles" })
        .click();
      await expect(input).toHaveValue('"Amber light"');
      await expect(rows).toHaveCount(1);
      await expect(rows.locator("mark")).toHaveText([
        "Amber light",
        "amber light",
      ]);
      if (width < 810)
        expect((await input.boundingBox())!.y).toBeGreaterThan(690);
      await page.screenshot({ path: info.outputPath("search.png") });
      const match = page.getByRole("button", { name: "Match case" });
      await match.click();
      await input.fill('"AMBER LIGHT"');
      await expect(rows).toHaveCount(0);
      await match.click();
      await expect(rows.locator("mark")).toHaveText([
        "Amber light",
        "amber light",
      ]);
      await rows.locator(".shelf-link").click();
      const sheet = page.getByRole("dialog", { name: "Passage preview" });
      const overlay = page
        .locator(".detent-sheet-overlay")
        .filter({ has: sheet });
      await expect(overlay).toHaveAttribute("data-detent", "detent 1");
      await expect(
        sheet.getByRole("button", { name: "Open article" }),
      ).toBeInViewport({ ratio: 1 });
      await expect(sheet.locator("mark")).toHaveText("Amber light");
      await expect(sheet.locator("mark")).toBeInViewport();
      await sheet.getByRole("button", { name: "Next passage" }).click();
      await expect(sheet.locator("mark")).toHaveText("amber light");
      await page.keyboard.press("ArrowLeft");
      await expect(sheet.locator("mark")).toHaveText("Amber light");
      await page.keyboard.press("ArrowRight");
      await expect(sheet.locator("mark")).toHaveText("amber light");
      // The final match has no trailing text to fill an expanded sheet.
      await sheet.getByRole("button", { name: "Expand preview" }).click();
      await expect(overlay).toHaveAttribute("data-detent", "full");
      await expect(sheet.locator("mark")).toBeInViewport();
      await sheet.getByRole("button", { name: "Collapse preview" }).click();
      await expect(overlay).toHaveAttribute("data-detent", "detent 1");
      await expect(sheet.locator("mark")).toBeInViewport();
      await sheet.getByRole("button", { name: "Open article" }).click();
      const bar = page.locator(".article-find");
      await expect(bar).toContainText("2 / 2");
      const active = () =>
        page.evaluate(() =>
          [...CSS.highlights.get("article-current")!].map((r) =>
            (r as Range).toString(),
          ),
        );
      await expect.poll(active).toEqual(["amber light"]);
      await page.getByRole("button", { name: "Next match" }).click();
      await expect.poll(active).toEqual(["Amber light"]);
      await expect(bar).toContainText("1 / 2");
      await expect(page.locator(".prose em")).toBeInViewport();
      await page.screenshot({ path: info.outputPath("opened.png") });
      await page.getByRole("button", { name: "Close find" }).click();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      await page.evaluate(() => scrollTo(0, 540));
      await page.keyboard.press("Control+f");
      const find = page.getByRole("searchbox", { name: "Find in article" });
      await find.fill("beam");
      await expect(bar).toContainText("1 / 2");
      await find.press("Enter");
      await expect(bar).toContainText("2 / 2");
      await find.press("Escape");
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(540);
      if (width < 810) {
        await page.getByRole("button", { name: "Find in article" }).click();
        await find.fill("beam");
        await expect(bar).toContainText("1 / 2");
        await page.getByRole("button", { name: "Back to library" }).click();
        await page
          .getByRole("button", { name: "Article", exact: true })
          .click();
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(540);
      }
      await page.goBack();
      await expect(input).toHaveValue('"AMBER LIGHT"');
      await page
        .getByRole("button", { name: "Search titles, sites and tags" })
        .click();
      await expect(input).toHaveValue('"AMBER LIGHT"');
      await input.fill("#nat");
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("Glass in winter");
    },
  );
}

function panViewport(page: Page, offset: number) {
  return page.evaluate((value) => {
    Object.defineProperty(visualViewport, "offsetTop", {
      configurable: true,
      value,
    });
    visualViewport!.dispatchEvent(new Event("scroll"));
  }, offset);
}

test.describe("phone keyboard", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("pulling past the top keeps the shelf tabs and search in place", async ({
    page,
    context,
  }) => {
    await signUp(context);
    await page.goto("/");
    const tabs = page.locator(".shelf-tabs");
    const dock = page.locator(".shelf-find");
    const field = page.getByRole("searchbox", { name: "Search articles" });
    await expect(field).toBeVisible();
    const resting = await field.boundingBox();
    // iOS reports a negative visual offset throughout the pull and rebound.
    for (const offset of [-160, -70, 0]) {
      await panViewport(page, offset);
      await expect(dock).not.toHaveAttribute("data-keyboard");
      await expect(tabs).toBeVisible();
      expect(await field.boundingBox()).toEqual(resting);
    }
  });
  test("the dock follows the visual viewport and stays still for taps", async ({
    page,
    context,
  }) => {
    await signUp(context);
    const a = article("https://example.com/lake", { title: "Lake views" });
    await phone(context.request).push(a.records);
    await page.goto("/");
    const field = page.getByRole("searchbox", { name: "Search articles" });
    const top = async () => Math.round((await field.boundingBox())!.y);
    await expect(field).toBeVisible();
    const resting = await top();
    await field.tap();
    await expect.poll(top).toBe(resting);
    await field.fill("la");
    await expect
      .poll(() =>
        page.locator(".shelf-find").evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return document.elementFromPoint(rect.left + 8, rect.top + 4) === el;
        }),
      )
      .toBe(true);
    await page
      .getByRole("button", { name: "Search inside all articles" })
      .tap();
    await expect(
      page.getByRole("searchbox", { name: "Search inside articles" }),
    ).toHaveValue("la");
    await page
      .getByRole("button", { name: "Search titles, sites and tags" })
      .tap();
    await expect(field).toHaveValue("la");
    await expect.poll(top).toBe(resting);
    // A simulated 312 px keyboard, with the layout viewport unchanged.
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", {
        configurable: true,
        value: 532,
      });
      visualViewport!.dispatchEvent(new Event("resize"));
    });
    await expect.poll(top).toBeLessThan(500);
    expect(await top()).toBeGreaterThan(465);
    const raised = await top();
    // A pull while typing must not add distance to the keyboard lift.
    await panViewport(page, -70);
    expect(await top()).toBe(raised);
    // Safari can also pan down to keep a focused field visible.
    await panViewport(page, 40);
    expect(await top()).toBe(raised + 40);
    await panViewport(page, 0);
    await page.getByRole("button", { name: "Match case" }).tap();
    await expect(page.locator(".shelf-row")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .first()
      .tap();
    await expect(field).toHaveValue("");
    await page.evaluate(() => {
      Reflect.deleteProperty(visualViewport!, "height");
      visualViewport!.dispatchEvent(new Event("resize"));
    });
    await expect.poll(top).toBe(resting);
    await page.getByRole("button", { name: "Done", exact: true }).tap();
    await expect(
      page.getByRole("button", { name: "View, Inbox" }),
    ).toBeVisible();
  });
});

test("a second tab downloads a missing text while shelf search is open", async ({
  page,
  context,
}) => {
  await signUp(context);
  const item = article("https://example.com/lake", { title: "The lake" });
  await phone(context.request).push(item.records);
  await addText(context.request, item, "<p>Willows along the riverbank.</p>");
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
      configurable: true,
    }),
  );
  await page.goto("/");
  const search = page.getByRole("searchbox", { name: "Search articles" });
  await expect(page.locator(".shelf-row")).toHaveCount(1);
  await search.fill("riverbank");
  await page
    .getByRole("button", { name: "Search inside all articles" })
    .click();
  await expect(page.locator(".shelf-row")).toHaveCount(0);

  const second = await context.newPage();
  await second.goto("/settings");
  await expect(second.locator(".offline-status")).toContainText("1 of 1");
  await expect(page.locator(".find-excerpt mark")).toHaveText("riverbank");
});

test("expand one article, jump to a later passage and search everywhere from the reader", async ({
  page,
  context,
}) => {
  await signUp(context);
  const item = article("https://example.org/frost", {
    title: "Moonlit garden",
  });
  const other = article("https://example.org/birch", { title: "Winter" });
  await phone(context.request).push([...item.records, ...other.records]);
  await addText(
    context.request,
    item,
    ["A", "B", "C", "D"]
      .map((letter) => "<p>Winter scene " + letter + ".</p>")
      .join(""),
  );
  await addText(context.request, other, "<p>January winds.</p>");
  await page.goto("/");
  const input = page.locator(".shelf-find input");
  await input.fill("winter");
  const rows = page.locator(".shelf-row");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Winter");
  await page.keyboard.press("Control+Shift+f");
  await expect(input).toHaveValue("winter");
  await expect(rows).toHaveCount(1);
  const excerpts = rows.locator(".find-excerpt");
  await expect(excerpts).toHaveCount(2);
  await rows.getByRole("button", { name: "Show more passages" }).click();
  await expect(excerpts).toHaveCount(4);
  await page.setViewportSize({ width: 390, height: 844 });
  await rows.getByRole("button", { name: "Show fewer passages" }).click();
  await expect(excerpts).toHaveCount(2);
  await rows.getByRole("button", { name: "Show more passages" }).click();
  await expect(excerpts).toHaveCount(4);
  await excerpts.last().click();
  const preview = page.getByRole("dialog", { name: "Passage preview" });
  await expect(preview).toContainText("4 of 4");
  await expect(
    preview.getByRole("button", { name: "Next passage" }),
  ).toBeDisabled();
  await preview.getByRole("button", { name: "Close preview" }).click();
  await expect(preview).toHaveCount(0);
  await expect(excerpts).toHaveCount(4);
  await excerpts.last().click();
  await preview.getByRole("button", { name: "Open article" }).click();
  await expect(page.locator(".article-find")).toContainText("4 / 4");
  await page.getByRole("searchbox", { name: "Find in article" }).fill("scene");
  const match = page.getByRole("button", { name: "Match case" });
  await match.click();
  await page.keyboard.press("Meta+Shift+f");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("scene");
  await expect(match).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toContainText("Moonlit garden");
  await input.press("Escape");
  await input.fill("Winter");
  await expect(rows).toContainText("Winter");
  await expect(rows.locator(".find-excerpt")).toHaveCount(0);
  await input.fill("C");
  await expect(rows).toContainText("Winter");
  await page
    .getByRole("button", { name: "Search inside all articles" })
    .click();
  await expect(excerpts).toHaveText(["Winter scene C."]);
});

test("highlighted text has one preview and a note jumps to its passage", async ({
  page,
  context,
}) => {
  await signUp(context);
  const item = article("https://example.com/garden", {
    title: "Moonlit garden",
  });
  const quote = "Blossoms opened in the evening.";
  await phone(context.request).push(item.records);
  await addText(
    context.request,
    item,
    "<p>Winter dawn.</p><p>Winter dusk.</p><p>Rain returned.</p>" +
      paragraphs(18) +
      "<p>" +
      quote +
      "</p>" +
      paragraphs(20),
  );
  function annotation(
    id: string,
    exact: string,
    note: string,
    isHighlighted: boolean,
    suffix = "",
  ) {
    return {
      key: "annotation/" + id,
      value: JSON.stringify({
        id,
        articleURL: item.url,
        note,
        isHighlighted,
        colour: "yellow",
        quote: { exact, start: 0, prefix: "", suffix },
        createdAt: 800000000,
        updatedAt: 800000000,
      }),
    };
  }
  await phone(context.request, "arctic-annotations").push([
    annotation(
      "73FB89D7-1802-449D-B9A4-D797631DA549",
      quote,
      "Remember the jasmine",
      true,
    ),
    annotation(
      "73FB89D7-1802-449D-B9A4-D797631DA550",
      "Winter",
      "",
      true,
      " dusk.",
    ),
    annotation(
      "73FB89D7-1802-449D-B9A4-D797631DA551",
      "Rain",
      "A note with no highlight",
      false,
    ),
  ]);
  await page.goto("/");
  const input = page.locator(".shelf-find input");
  await input.fill("blossoms");
  await expect(page.locator(".shelf-row")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Search inside all articles" })
    .click();
  const matches = page.locator(".shelf-passages");
  await expect(matches).toContainText("Highlight");
  await expect(matches.locator(".find-excerpt")).toHaveCount(1);
  await input.fill("winter");
  await expect(matches).toContainText("Winter dawn.");
  await expect(
    matches.getByRole("button", { name: /Highlight/ }).locator(".find-excerpt"),
  ).toHaveText("Winter…");
  await input.fill("rain");
  await expect(matches).toContainText("Rain returned.");
  await expect(matches).not.toContainText("Highlight");
  await input.fill("jasmine");
  await matches.getByRole("button", { name: /Note.*jasmine/ }).click();
  await expect(
    page.getByRole("dialog", { name: "Passage preview" }),
  ).toContainText(quote);
  await page.getByRole("button", { name: "Open article" }).click();
  await expect(page.locator(".prose p", { hasText: quote })).toBeInViewport();
});
