import { test, expect } from "@playwright/test";
import { signUp, article, addText, phone, paragraphs } from "./phone";

test("shelf colours follow the mode, preserve type and reach the reader", async ({
  page,
  context,
}, info) => {
  await signUp(context);
  const first = article("https://example.com/colour", {
    title: "At the water’s edge",
  });
  await phone(context.request).push(first.records);
  await addText(context.request, first, paragraphs(45));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/library");
  await expect(page.locator(".card[data-copy]")).toHaveCount(1);
  await page.getByRole("link", { name: "Reading shelf" }).click();
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  await button("View, Inbox").click();
  await button("Highlights").click();
  const illustration = page.locator(".notebook-intro img");
  await illustration.evaluate((img: HTMLImageElement) => img.decode());
  await expect(illustration).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("first-highlight.png"),
    animations: "disabled",
  });
  await button("View, Highlights").click();
  await page
    .locator(".shelf-view-menu")
    .getByRole("button", { name: "Inbox", exact: true })
    .click();
  await button("Settings").click();
  await page.getByText("Light", { exact: true }).click();
  await button(/^Theme/).click();
  await button("Folio").click();
  await expect(page.locator(".edition-preview")).toHaveAttribute(
    "data-edition",
    "Folio",
  );
  await button("Done").click();
  await button(/^Typography/).click();
  await button("Larger text").click();
  await button("Done").click();
  await button(/^Colours/).click();
  // The mode and palette prints must decode in the disconnected shelf too.
  for (const [selector, pseudo] of [
    [".pref-landscape", null],
    [".colour-list .colour-swatch", "::after"],
  ] as const) {
    await page
      .locator(selector)
      .first()
      .evaluate(async (el, pseudo) => {
        const url = getComputedStyle(el, pseudo).backgroundImage.match(
          /^url\("(.+)"\)$/,
        )?.[1];
        if (!url) throw Error("Missing settings artwork");
        const image = new Image();
        image.src = url;
        await image.decode();
      }, pseudo);
  }
  const choose = (name: string) =>
    page.getByRole("radio", { name, exact: true }).check({ force: true });
  const body = page.locator("body");
  const preview = page.locator(".colour-preview");
  const fit = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(page.viewportSize()!.width);
  for (const [name, paper] of [
    ["Arctic", "rgb(255, 255, 255)"],
    ["Flexoki", "rgb(255, 252, 240)"],
    ["Night", "rgb(241, 241, 245)"],
    ["Pine", "rgb(239, 243, 236)"],
  ] as const) {
    await choose(name);
    await expect(preview).toHaveCSS("background-color", paper);
    await expect(body).toHaveCSS("background-color", paper);
    await expect(page.locator(".reading-sample")).toHaveCSS(
      "font-size",
      "22px",
    );
  }
  await page.screenshot({
    path: info.outputPath("colours.png"),
    animations: "disabled",
  });
  await button("Done").click();
  await page.screenshot({
    path: info.outputPath("settings-pine.png"),
    animations: "disabled",
  });
  await page.getByText("Dark", { exact: true }).click();
  await expect(body).toHaveCSS("background-color", "rgb(20, 33, 29)");
  await page.reload();
  await button(/^Colours/).click();
  await expect(page.getByRole("radio", { name: "Pine" })).toBeChecked();
  await page.screenshot({
    path: info.outputPath("colours-dark.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 320, height: 740 });
  await fit();
  await button("Done").click();
  await button("Back to library").click();
  await expect(body).toHaveCSS("background-color", "rgb(20, 33, 29)");
  await page.locator(".shelf-row .shelf-link").click();
  await expect(page.locator(".type-study")).toHaveAttribute(
    "data-edition",
    "Folio",
  );
  await expect(page.locator(".prose")).toHaveCSS("font-size", "22px");
  await expect(body).toHaveCSS("background-color", "rgb(20, 33, 29)");
  await button("Back to library").click();
  await button("Settings").click();
  await button(/^Colours/).click();
  await choose("Original");
  await expect(preview).toHaveCSS("background-color", "rgb(33, 30, 27)");
});

test.describe("Notebook", () => {
  test.use({ hasTouch: true });
  test("the shelf finds synced notes and marks, opens their passages and preserves search", async ({
    page,
    context,
  }, info) => {
    await signUp(context);
    const a = article("https://longreads.com/sea", {
      title: "At the water’s edge",
      archived: true,
    });
    const b = article("https://parisreview.org/winter", {
      title: "A winter notebook",
    });
    await phone(context.request).push([...a.records, ...b.records]);
    const exact = "The sea keeps a different calendar";
    const sentence = exact + " from the one we hang on the wall.";
    const paragraph =
      "On our first morning, the harbour was quiet. " +
      sentence +
      " By noon the path across the bay had disappeared.";
    const second =
      "A map of the ice is already out of date by the time you finish drawing it.";
    const html = paragraphs(80)
      .replace(
        /<p>Paragraph 33[^<]+<\/p>/,
        "<p>" + paragraph.replace("different", "<em>different</em>") + "</p>",
      )
      .replace(/<p>Paragraph 47[^<]+<\/p>/, "<p>" + second + "</p>");
    await addText(context.request, a, html);
    await addText(context.request, b, paragraphs(20));
    const mark = (
      url: string,
      exact: string,
      note: string,
      colour: string,
      i: number,
    ) => {
      const id = crypto.randomUUID().toUpperCase();
      return {
        key: "annotation/" + id,
        value: JSON.stringify({
          id,
          articleURL: url,
          createdAt: 800000000 + i,
          updatedAt: 800000000 + i,
          note,
          colour,
          isHighlighted: !!exact,
          quote: exact
            ? { exact, prefix: "", suffix: "", start: i === 3 ? 33 : 47 }
            : undefined,
        }),
      };
    };
    await phone(context.request, "arctic-reading").push([
      {
        key: "session/position/" + a.id + "/phone",
        value: JSON.stringify({
          index: 10,
          progress: 0.125,
          fraction: 0,
          anchor: paragraphs(11).split("<p>")[11]!.replace("</p>", ""),
          savedAt: Date.now(),
        }),
      },
    ]);
    await phone(context.request, "arctic-annotations").push([
      mark(
        b.url,
        "",
        "Look up the field diaries from the first expedition.",
        "yellow",
        1,
      ),
      mark(a.url, exact, "Look again when the tide turns.", "sage", 3),
      mark(a.url, second, "", "rose", 2),
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/shelf");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("View, Inbox").click();
    await expect(button("Highlights")).toContainText("3");
    await button("Highlights").click();
    const groups = page.locator(".shelf-highlights section");
    await expect(groups).toHaveCount(2);
    await expect(groups.first()).toContainText("At the water’s edge");
    await expect(groups.last()).toContainText("first expedition");
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: info.outputPath("highlights.png"),
      animations: "disabled",
    });
    await button("Hide passages").click();
    await expect(groups.first().locator("ol")).toHaveCSS("height", "0px");
    await button("Settings").click();
    await button("Back to library").click();
    await expect(groups.first().locator("ol")).toHaveCSS("height", "0px");
    await button("Show passages").click();
    await expect(groups.first().locator("ol")).not.toHaveCSS("height", "0px");
    await button("Share passage").first().click();
    const canvas = page.locator('.share-passage canvas[aria-hidden="false"]');
    await expect(canvas).toHaveAttribute("aria-label", exact);
    const hasInk = () =>
      canvas.evaluate((el: HTMLCanvasElement) => {
        const { data } = el
          .getContext("2d")!
          .getImageData(0, 0, el.width, el.height);
        for (let i = 0; i < data.length; i += 4)
          if (data[i]! - data[i + 2]! > 40) return true;
        return false;
      });
    expect(await hasInk()).toBe(false);
    await expect(button("Sentence")).toBeVisible();
    await page.screenshot({
      path: info.outputPath("quote.png"),
      animations: "disabled",
    });
    const plainDownload = page.waitForEvent("download");
    await button("Save image").click();
    await (await plainDownload).saveAs(info.outputPath("plain.png"));
    await button("Sentence").click();
    await expect(canvas).toHaveAttribute("aria-label", sentence);
    await button("Paragraph").click();
    await expect(canvas).toHaveAttribute("aria-label", paragraph);
    expect(await hasInk()).toBe(true);
    await page.screenshot({
      path: info.outputPath("context.png"),
      animations: "disabled",
    });
    const download = page.waitForEvent("download");
    await button("Save image").click();
    const image = await download;
    expect(image.suggestedFilename()).toBe("passage.png");
    await image.saveAs(info.outputPath("passage.png"));
    await button("Lagoon background").click();
    await expect(button("Lagoon background")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.keyboard.press("ArrowRight");
    await expect(button("Dusk background")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await button("Glass background").click();
    await expect(button("Glass background")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await button("Quote").click();
    await expect(canvas).toHaveAttribute("aria-label", exact);
    await expect(button("Save image")).toBeEnabled();
    await page.screenshot({
      path: info.outputPath("glass.png"),
      animations: "disabled",
    });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const geometry = await canvas.evaluate((c) => {
        const preview = c.closest(".passage-paper")!;
        const dialog = c.closest("dialog")!;
        const action = dialog.querySelector(".passage-send button")!;
        const radius = (el: Element) =>
          parseFloat(getComputedStyle(el).borderTopLeftRadius);
        const group = dialog.querySelector(".passage-length")!;
        const gap = radius(dialog) - radius(action);
        const outer = dialog.getBoundingClientRect();
        const left = action.getBoundingClientRect();
        const right = dialog
          .querySelector(".passage-send button:last-child")!
          .getBoundingClientRect();
        return {
          frame: radius(preview),
          edges: [
            left.left - outer.left,
            outer.right - right.right,
            outer.bottom - left.bottom,
          ],
          gap,
          selection:
            radius(group) -
            radius(group.querySelector("i")!) -
            parseFloat(getComputedStyle(group).borderTopWidth),
        };
      });
      expect(geometry.frame).toBe(16);
      for (const edge of geometry.edges)
        expect(edge).toBeCloseTo(geometry.gap, 1);
      expect(geometry.selection).toBe(0);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const exportFile = page.waitForEvent("download");
    await button("Save image").click();
    const saved = await exportFile;
    await saved.saveAs(info.outputPath("glass-quote.png"));
    const bytes = await (await saved.createReadStream()).toArray();
    // The PNG should have the same typesetting and the chosen texture.
    const matches = await canvas.evaluate(
      async (c: HTMLCanvasElement, url) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const output = document.createElement("canvas");
        output.width = img.width;
        output.height = img.height;
        const ctx = output.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const center = (el: HTMLCanvasElement) =>
          el
            .getContext("2d")!
            .getImageData(100, 120, c.width - 200, c.height - 240).data;
        const original = center(c);
        const pixels = center(output);
        const glass = document.querySelector<HTMLCanvasElement>(
          ".passage-backgrounds canvas:last-child",
        )!;
        // Compare a strip rather than a single edge pixel. Glass ridges
        // sample differently at preview and export resolutions.
        const strip = document.createElement("canvas");
        strip.width = 120;
        strip.height = 78;
        const sample = (el: HTMLCanvasElement) => {
          const row = strip.getContext("2d")!;
          row.clearRect(0, 0, 120, 78);
          row.drawImage(el, 0, 0, 120, 78);
          return row.getImageData(12, 1, 96, 1).data;
        };
        const expected = sample(glass);
        const actual = sample(output);
        const averageError =
          expected.reduce(
            (sum, value, i) => sum + Math.abs(actual[i]! - value),
            0,
          ) / expected.length;
        return {
          // The background runs to all four edges of the exported PNG.
          opaque: [0, img.width - 1].every((x) =>
            [0, img.height - 1].every(
              (y) => ctx.getImageData(x, y, 1, 1).data[3] === 255,
            ),
          ),
          quote: original.every((v, i) => pixels[i] === v),
          glass: averageError < 6,
        };
      },
      "data:image/png;base64," + Buffer.concat(bytes).toString("base64"),
    );
    expect(matches).toEqual({ quote: true, glass: true, opaque: true });
    await page.keyboard.press("Escape");
    await expect(canvas).toHaveCount(0);
    await button("Share passage").last().click();
    await expect(canvas).toHaveAttribute("aria-label", second);
    await button("Close").click();
    await expect(canvas).toHaveCount(0);
    const search = page.getByRole("searchbox", {
      name: "Search highlights and notes",
    });
    await search.fill("absent");
    await expect(
      page.getByText("No matching highlights or notes."),
    ).toBeVisible();
    await expect(page.locator(".notebook-intro")).toHaveCount(0);
    await search.fill("winter");
    await expect(groups).toHaveCount(1);
    await expect(groups.first()).toContainText("first expedition");
    await search.fill("tide");
    await expect(groups).toHaveCount(1);
    await page.locator(".shelf-quote").click();
    await expect(
      page.locator(".study-sheet .prose p").nth(32),
    ).toBeInViewport();
    await expect(
      page.locator(".passage-ink .arctic-ink").first(),
    ).toBeAttached();
    await page.locator(".study-sheet .prose p").nth(33).click();
    await expect(page.locator(".study-bar")).not.toHaveAttribute(
      "data-hidden",
      "",
    );
    await button("Inbox").click();
    await expect(search).toHaveValue("tide");
    await button("Article").click();
    await expect(
      page.locator(".study-sheet .prose p").nth(32),
    ).toBeInViewport();
    await page.locator(".study-sheet .prose p").nth(33).click();
    await button("Back to library").click();
    await expect(search).toHaveValue("tide");
    await expect(page.locator(".shelf-quote")).toHaveCount(1);
    await groups
      .first()
      .getByRole("button", { name: "At the water’s edge" })
      .click();
    await expect(
      page.locator(".study-sheet .prose p").nth(10),
    ).toBeInViewport();
    await page.locator(".study-sheet .prose p").nth(11).click();
    await button("Back to library").click();
    await button("Done").click();
    await expect(groups).toHaveCount(2);
    await button("View, Highlights").click();
    await page
      .locator(".shelf-view-menu")
      .getByRole("button", { name: "Inbox", exact: true })
      .click();
    await expect(page.locator(".shelf-row")).toHaveCount(1);
    await page.goBack();
    await expect(page.locator(".study-sheet .prose")).toBeVisible();
    await page.goBack();
    await expect(button("View, Highlights")).toBeVisible();
    await expect(page).toHaveURL(/view=highlights/);
  });
});
