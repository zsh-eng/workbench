import { expect, test } from "@playwright/test";
import {
  addText,
  article,
  eventually,
  paragraphs,
  phone,
  signUp,
  TITLE,
} from "./phone";

test.beforeEach(async ({ context }) => {
  await signUp(context);
  // Publisher images, as a site serves them: a 1200 × 630 picture.
  await context.route("https://images.example/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#9ab"/></svg>',
    }),
  );
});

test("a card without text says so once the text records are here", async ({
  page,
  context,
}) => {
  const floe = article("https://example.com/floe", { title: "A floe at dawn" });
  const tundra = article("https://example.com/tundra", {
    title: "The tundra in winter",
  });
  await phone(context.request).push([...floe.records, ...tundra.records]);
  await addText(context.request, floe, paragraphs(12));

  await page.goto("/library");
  const card = (title: string) =>
    page.locator(".shelf-row", {
      has: page.locator("strong", { hasText: title }),
    });
  // A card's source line, or a wide row's time.
  await expect(card("A floe at dawn").locator("small")).toContainText("1 min");
  await expect(card("The tundra in winter").getByText("No text")).toBeVisible();
  await expect(card("A floe at dawn").getByText("No text")).toHaveCount(0);
});

test("standalone images reach phone edges while captions keep the text inset", async ({
  page,
  context,
}) => {
  const story = article("https://example.com/ridge", {
    title: "Beyond the ridge",
    image: "https://images.example/photos/mountain.jpg",
  });
  await phone(context.request).push(story.records);
  await addText(
    context.request,
    story,
    paragraphs(2) +
      '<figure><picture><img src="https://images.example/photos/snow.jpg"></picture><figcaption>Looking west.</figcaption></figure>' +
      '<p><img src="https://images.example/photos/lake.jpg"></p>' +
      '<p>Key <img width="20" src="https://images.example/photos/key.jpg"></p>' +
      paragraphs(10),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/library");
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(1);
  await page.locator(TITLE, { hasText: "Beyond the ridge" }).click();
  const picture = page.locator(".prose figure img");
  const caption = page.locator(".prose figcaption");
  const checkPhone = async (width: number, count: number) => {
    const images = page.locator(".hero img, .prose [data-figure] img");
    await expect(images).toHaveCount(count);
    for (const image of await images.all()) {
      await expect(image).toHaveCSS("width", width + "px");
      await expect(image).toHaveCSS("border-radius", "0px");
      expect((await image.boundingBox())!.x).toBe(0);
    }
    const text = (await page.locator(".prose p").first().boundingBox())!;
    expect(text.x).toBeGreaterThan(0);
    expect((await caption.boundingBox())!.x).toBe(text.x);
    await expect(page.locator('.prose img[width="20"]')).toHaveCSS(
      "width",
      "20px",
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  };
  await checkPhone(390, 3);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect
    .poll(async () => (await picture.boundingBox())!.width)
    .toBeGreaterThan((await caption.boundingBox())!.width);
  await page.goto("/shelf");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.locator(".shelf-row .shelf-link").first().click();
  await checkPhone(320, 3);
});

test("shows the cover image once when the text starts with it", async ({
  page,
  context,
}) => {
  // The text has the cover through an image proxy, at another size.
  const floe = article("https://example.com/floe", {
    title: "A floe at dawn",
    image: "https://images.example/photos/floe-at-dawn-1200x630.jpg",
  });
  const tundra = article("https://example.com/tundra", {
    title: "The tundra in winter",
    image: "https://images.example/photos/tundra.jpg",
  });
  await phone(context.request).push([...floe.records, ...tundra.records]);
  await addText(
    context.request,
    floe,
    `<figure><img src="https://images.example/_next/image?url=%2Fphotos%2Ffloe-at-dawn.jpg&w=3840"><figcaption>The floe, from the ship.</figcaption></figure>${paragraphs(12)}`,
  );
  await addText(
    context.request,
    tundra,
    `<p><img src="https://images.example/photos/reindeer.jpg"></p>${paragraphs(12)}`,
  );

  await page.goto("/library");
  // The cards show reading times once the text records arrive.
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(2);
  const prose = page.locator(".prose");
  const open = async (title: string) => {
    await page.locator(TITLE, { hasText: title }).click();
    await expect(prose).toContainText("Paragraph 12.");
  };

  // The picture shows once. The page waits only a moment for its text; a
  // text that arrives later keeps the cover and drops its own copy.
  await open("A floe at dawn");
  await expect(page.locator(".hero img, .prose img")).toHaveCount(1);
  // With the text ready, its own image and caption take the cover's place.
  await page.goBack();
  await open("A floe at dawn");
  await expect(page.locator(".hero")).toHaveCount(0);
  await expect(prose.locator("img")).toHaveCount(1);
  await expect(prose.locator("figcaption")).toHaveText(
    "The floe, from the ship.",
  );

  await prose.locator("img").click();
  const viewer = page.getByRole("dialog");
  await expect(viewer).toBeVisible();
  await viewer.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(viewer).toContainText("150%");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(prose).toBeVisible();

  // Another picture in the text shows with the cover.
  await page.goBack();
  await open("The tundra");
  await expect(page.locator(".hero img")).toHaveCount(1);
  await expect(prose.locator("img")).toHaveCount(1);
  await page.getByRole("button", { name: "Enlarge cover" }).press("Enter");
  await expect(viewer.locator("[data-current] img")).toHaveAttribute(
    "src",
    /tundra/,
  );
  await viewer.getByRole("button", { name: "Close", exact: true }).click();
});

test("shows article published date, hides profile-pic covers, and cleans Beehiiv avatar/duplicate hero", async ({
  page,
  context,
}) => {
  await context.route("https://media.beehiiv.com/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400"><rect width="1200" height="400" fill="#567"/></svg>',
    }),
  );
  const beehiiv = article(
    "https://jackieatdamovies.beehiiv.com/p/analyzing-nathan-fielder-s-headphones",
    {
      title: "Analyzing Nathan Fielder's Headphones",
      subtitle:
        "From Jon Benjamin Has A Van all the way through You Can See Everything, Nathan Fielder is obsessed with showing characters wearing audio equipment. Why?",
      image:
        "https://media.beehiiv.com/cdn-cgi/image/fit=scale-down,quality=80,width=1200/uploads/asset/file/eb4f0aa7-dacd-4b59-af47-98cfb3dcac17/nathanevolution.png?t=1797533168",
    },
  );
  const xProfileCover = article("https://x.com/ada/status/999", {
    title: "Ada (@ada) on X",
    image:
      "https://pbs.twimg.com/profile_images/1284159487453081601/P0IRO1B9_400x400.jpg",
  });
  await phone(context.request).push([
    ...beehiiv.records,
    ...xProfileCover.records,
  ]);
  await addText(
    context.request,
    beehiiv,
    `<p>From Jon Benjamin Has A Van all the way through You Can See Everything, Nathan Fielder is obsessed with showing characters wearing audio equipment. Why?</p>` +
      `<img src="https://media.beehiiv.com/cdn-cgi/image/format=auto,width=128,height=128,fit=crop/static_assets/gradient_avatar_4.png" alt="Jack Moore">` +
      `<p><a href="https://jackieatdamovies.beehiiv.com/authors/jack-moore">Jack Moore</a></p><p>Dec 17, 2026</p><p>•</p><p>8 min read</p>` +
      `<div><picture><img src="https://media.beehiiv.com/cdn-cgi/image/fit=scale-down,quality=80,width=720/uploads/asset/file/b2e1be15-84f7-4c6d-b053-fde1abf3939d/image.png?t=1797533101" alt="" width="1200" height="397"></picture></div>` +
      `${paragraphs(12)}` +
      `<div><h3>Keep Reading</h3><a href="https://jackieatdamovies.beehiiv.com/archive">View more</a></div>`,
    { byline: "Jack Moore", published: "2024-03-05" },
  );
  await addText(context.request, xProfileCover, paragraphs(12), {
    byline: "@ada",
    published: "2026-12-17",
  });

  await page.goto("/library");
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(2);

  await page.locator(TITLE, { hasText: "Nathan Fielder" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 12.");
  // Dates and time belong in the actions menu on every route.
  await expect(page.locator(".study-source")).toContainText("Jack Moore");
  await expect(page.locator(".study-source")).not.toContainText("Saved");
  await page.getByRole("button", { name: "Article actions" }).click();
  await expect(page.locator(".reader-details")).toContainText("2024");
  await expect(page.locator(".reader-details")).toContainText("Saved");
  await page.keyboard.press("Escape");
  // No duplicate OG hero, no inline avatar, no header/footer chrome.
  await expect(page.locator(".hero")).toHaveCount(0);
  await expect(page.locator(".prose img")).toHaveCount(1);
  await expect(page.locator(".prose")).not.toContainText("8 min read");
  await expect(page.locator(".prose")).not.toContainText("Keep Reading");

  // Profile picture imageURL never renders as a cover hero.
  await page.goBack();
  await page.locator(TITLE, { hasText: "Ada (@ada) on X" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 12.");
  await expect(page.locator(".hero")).toHaveCount(0);
});

test("counts reading time as the phone does and syncs it in the phone's format", async ({
  page,
  context,
}) => {
  const ice = article("https://example.com/ice-time", {
    title: "How sea ice keeps time",
  });
  await phone(context.request).push(ice.records);
  await addText(context.request, ice, paragraphs(40));
  await page.clock.install();
  await page.goto("/library");
  await page.locator(TITLE, { hasText: "sea ice" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 40.");
  // Read offline: a jump of the clock would time out a sync in flight. The
  // time counts all the same and uploads when the network returns.
  await context.setOffline(true);

  // 50 s between two actions counts; a pause over 3 minutes counts for
  // nothing.
  let x = 100;
  const act = () => page.mouse.move((x += 10), 300);
  await act();
  await page.clock.runFor(50_000);
  await act();
  // Stay beyond the 3 min idle cutoff but under the server’s 5 min clock skew limit.
  await page.clock.runFor(200_000);
  await act();
  await page.clock.runFor(20_000);
  await act();
  await page.getByRole("button", { name: "Article actions" }).click();
  await expect(page.locator(".reader-details")).toContainText("Read for 1 min");
  await page.keyboard.press("Escape");

  await expect(page.locator(".decision-menu")).toHaveCount(0);
  // Leaving the article ends the visit. Back online, it uploads: 70 s and
  // the moments around the actions, without the pause.
  await page.keyboard.press("Escape");
  await expect(page.locator(".shelf-main .shelf-link")).toHaveCount(1);
  await context.setOffline(false);
  const reading = phone(context.request, "arctic-reading");
  await eventually(
    async () =>
      [...(await reading.records()).values()].map(
        (record) => JSON.parse(record.value).seconds,
      )[0],
  ).toBeGreaterThanOrEqual(70);
  expect(
    JSON.parse([...(await reading.records()).values()][0]!.value).seconds,
  ).toBeLessThan(80);
  const [[key, record]] = [...(await reading.records())];
  expect(key).toMatch(/^session\/[0-9A-F-]{36}$/);
  const value = JSON.parse(record.value);
  expect(Object.keys(value)).toEqual([
    "articleURL",
    "id",
    "seconds",
    "startedAt",
    "updatedAt",
  ]);
  expect(value).toMatchObject({ articleURL: ice.url, id: key.slice(8) });
  // Swift reference dates: seconds since 2001.
  expect(value.startedAt).toBeGreaterThan(8e8);

  await page.goto("/reading");
  await expect(page.locator(".week-total")).toHaveText("1 min");
  await expect(page.locator(".read-rows li")).toHaveText([
    /How sea ice keeps time\s*1 min/,
  ]);
});

test("highlights and notes passages in the phone's format, and shows the phone's", async ({
  page,
  context,
}) => {
  const floe = article("https://example.com/floe-notes", {
    title: "Notes on a floe",
  });
  await phone(context.request).push(floe.records);
  await addText(context.request, floe, paragraphs(12));
  await page.goto("/library");
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(1);
  await page.locator(TITLE, { hasText: "Notes on a floe" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 12.");

  // Select the start of the third paragraph, as a reader would.
  await page.evaluate(() => {
    const text = document.querySelectorAll(".prose p")[2]!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, "Paragraph 3. Sea ice forms".length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.getByRole("button", { name: "Highlight sage" }).click();
  // A highlighter's strokes under the text, in the colour's ink.
  const strokeOf = (colour: string) =>
    page.evaluate((colour) => {
      const ink = document.querySelector(
        `.passage-ink .arctic-ink[style*="--hl-ink-${colour}"]`,
      );
      const rect = ink?.parentElement?.getBoundingClientRect();
      return rect ? { x: rect.left + 20, y: rect.top + rect.height / 2 } : null;
    }, colour);
  await eventually(async () => (await strokeOf("sage")) !== null).toBe(true);

  const annotations = phone(context.request, "arctic-annotations");
  await eventually(async () => (await annotations.records()).size).toBe(1);
  const [[key, record]] = [...(await annotations.records())];
  expect(key).toMatch(/^annotation\/[0-9A-F-]{36}$/);
  const value = JSON.parse(record.value);
  expect(Object.keys(value)).toEqual([
    "articleURL",
    "colour",
    "createdAt",
    "id",
    "isHighlighted",
    "note",
    "quote",
    "updatedAt",
  ]);
  expect(value).toMatchObject({
    articleURL: floe.url,
    colour: "sage",
    isHighlighted: true,
    note: "",
    quote: { exact: "Paragraph 3. Sea ice forms" },
  });
  expect(Object.keys(value.quote)).toEqual([
    "exact",
    "prefix",
    "start",
    "suffix",
  ]);
  expect(value.quote.prefix).toMatch(/goes\.$/);

  // Select the highlight, and write a note on it.
  const box = (await strokeOf("sage"))!;
  await page.mouse.click(box.x, box.y);
  // With room beside the sheet, the note opens as a card in its margin.
  await page.getByRole("button", { name: "Note", exact: true }).click();
  await page.getByPlaceholder("Write a note").fill("Floes keep a calendar.");
  await eventually(
    async () =>
      JSON.parse([...(await annotations.records()).values()][0]!.value).note,
  ).toBe("Floes keep a calendar.");

  // The phone's passage finds its place by text, though its offset differs.
  await annotations.push([
    {
      key: "annotation/6F1C2C1E-9A4B-4C55-8E61-1D2B3C4D5E6F",
      value: JSON.stringify({
        articleURL: floe.url,
        colour: "rose",
        createdAt: 800_000_000,
        id: "6F1C2C1E-9A4B-4C55-8E61-1D2B3C4D5E6F",
        isHighlighted: true,
        note: "",
        quote: {
          exact: "Paragraph 7.",
          prefix: "where it goes.",
          start: 9999,
          suffix: " Sea ice",
        },
        updatedAt: 800_000_000,
      }),
    },
  ]);
  await page.keyboard.press("Escape");
  await page.reload();
  await eventually(async () => (await strokeOf("rose")) !== null).toBe(true);
  await expect(page.locator(".margin .note-card")).toHaveText([
    /Floes keep a calendar\./,
  ]);
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.locator(".notes-panel .passage")).toHaveText([
    /Paragraph 3\. Sea ice formsFloes keep a calendar\./,
    /Paragraph 7\./,
  ]);
  await page.keyboard.press("Escape");

  // The Highlights page opens a passage in its article.
  await page.goto("/highlights");
  await expect(page.locator(".notebook-source h3")).toHaveText([
    "Notes on a floe",
  ]);
  await page.locator(".shelf-quote", { hasText: "Paragraph 7." }).click();
  // The passage gone to deepens.
  await eventually(() =>
    page.evaluate(
      () =>
        document
          .querySelector('.arctic-ink[style*="--hl-ink-rose"]')
          ?.hasAttribute("data-deep") ?? false,
    ),
  ).toBe(true);

  // Remove leaves a tombstone, as on the phone.
  await eventually(async () => (await strokeOf("rose")) !== null).toBe(true);
  const rose = (await strokeOf("rose"))!;
  await page.mouse.click(rose.x, rose.y);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await eventually(
    async () =>
      JSON.parse(
        (await annotations.records()).get(
          "annotation/6F1C2C1E-9A4B-4C55-8E61-1D2B3C4D5E6F",
        )!.value,
      ).deletedAt,
  ).toBeGreaterThan(800_000_000);
  await eventually(async () => await strokeOf("rose")).toBe(null);
});

test("reading down hides the desktop header and phone toolbar until a short upward scroll or the end", async ({
  page,
  context,
}) => {
  const item = article("https://example.com/scroll", { title: "The crossing" });
  await phone(context.request).push(item.records);
  await addText(context.request, item, paragraphs(80));
  await page.goto("/library");
  await page.locator(TITLE, { hasText: "The crossing" }).click();
  await page.locator(".prose p").last().waitFor();
  for (const [width, selector] of [
    [1280, ".study-bar"],
    [390, ".study-bar"],
  ] as const) {
    await page.setViewportSize({ width, height: 820 });
    const bar = page.locator(selector);
    await expect(bar).toHaveCSS("opacity", "1");
    await page.evaluate(() => scrollTo(0, 400));
    await expect(bar).toHaveCSS("opacity", "0");
    await expect(bar).toHaveCSS("pointer-events", "none");
    await page.evaluate(() => scrollBy(0, -4));
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(bar).toHaveAttribute("data-hidden", "");
    await page.evaluate(() => scrollBy(0, -12));
    await expect(bar).toHaveCSS("opacity", "1");
    await page.evaluate(() => scrollBy(0, 50));
    await expect(bar).toHaveCSS("opacity", "0");
    await page.evaluate(() =>
      scrollTo(0, document.documentElement.scrollHeight),
    );
    await expect(bar).toHaveCSS("opacity", "1");
    await page.evaluate(() => scrollTo(0, 0));
  }
});

test("a long read opens as a feature, under its site's name, with an initial, an end mark and its footnotes beside the text", async ({
  page,
  context,
}) => {
  // The publisher suffix names the site; the first paragraph is long
  // enough for a three-line initial.
  const floe = article("https://example.com/long-floe", {
    title: "The long floe | Example",
  });
  const opening = `<p>${"Sea ice keeps time in layers. ".repeat(16)}</p>`;
  const marked = `<p>A floe with a note<sup id="fnref:1"><a href="https://example.com/long-floe#fn:1">1</a></sup> beside it.</p>`;
  const notes = `<hr><div id="footnotes"><ol><li id="fn:1"><p>Ice remembers.<a title="return to article" href="https://example.com/long-floe#fnref:1">↩</a></p></li></ol></div>`;
  await phone(context.request).push(floe.records);
  await addText(
    context.request,
    floe,
    `${opening}${paragraphs(100)}<figure><img width="1200" height="630" src="https://images.example/photos/sea.jpg"></figure>${marked}${notes}`,
  );

  await page.goto("/library");
  await expect(page.locator(".shelf-domain")).toHaveText("example.com");
  await page.locator(TITLE, { hasText: "The long floe" }).click();
  await expect(page.locator(".study-sheet > h1")).toHaveText("The long floe");
  await expect(page.locator(".study-source a")).toHaveText("example.com");
  await expect(page.locator(".prose p[data-drop]")).toContainText(
    "Sea ice keeps time",
  );
  await expect(page.locator(".prose p[data-end]")).toContainText("beside it.");

  // With room beside the article, the note is in the right-hand gutter and
  // the list at the end goes; the article itself stays centred on a flat
  // ground, and selecting text neither remounts nor moves the sidenote.
  const note = page.locator('.sidenote[data-id="fn:1"]');
  await expect(note).toContainText("Ice remembers.");
  await expect(note).not.toContainText("↩");
  await expect(page.locator("#footnotes")).toBeHidden();

  const layout = await page.evaluate(() => {
    const article = document.querySelector<HTMLElement>(".article")!;
    const margin = document.querySelector<HTMLElement>(".margin")!;
    const articleRect = article.getBoundingClientRect();
    const marginRect = margin.getBoundingClientRect();
    const articleStyle = getComputedStyle(article);
    const bodyStyle = getComputedStyle(document.body);
    return {
      left: articleRect.left,
      right: articleRect.right,
      viewport: document.documentElement.clientWidth,
      marginRight: marginRect.right,
      boxShadow: articleStyle.boxShadow,
      articleBg: articleStyle.backgroundColor,
      bodyBg: bodyStyle.backgroundColor,
    };
  });
  expect(
    Math.abs(layout.left - (layout.viewport - layout.right)),
  ).toBeLessThanOrEqual(2);
  expect(layout.marginRight).toBeLessThanOrEqual(layout.viewport);
  const photo = (await page.locator(".prose figure img").boundingBox())!;
  expect(photo.x + photo.width).toBeLessThanOrEqual(layout.right);
  expect(layout.boxShadow).toBe("none");
  expect(["rgba(0, 0, 0, 0)", layout.bodyBg]).toContain(layout.articleBg);

  const beforeSelect = await page.evaluate(() => {
    const sidenote = document.querySelector<HTMLElement>(
      '.sidenote[data-id="fn:1"]',
    )!;
    (window as unknown as { __sidenote?: HTMLElement }).__sidenote = sidenote;
    const marked = document.querySelector('sup[id="fnref:1"]')!.parentElement!;
    marked.scrollIntoView({ block: "center" });
    return sidenote.getBoundingClientRect().top;
  });
  await page.evaluate(() => {
    const marked = document.querySelector('sup[id="fnref:1"]')!.parentElement!;
    const text = marked.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, "A floe with a note".length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await expect(
    page.getByRole("button", { name: "Highlight yellow" }),
  ).toBeVisible();
  const duringSelect = await page.evaluate(() => {
    const sidenote = document.querySelector<HTMLElement>(
      '.sidenote[data-id="fn:1"]',
    )!;
    return {
      sameNode:
        sidenote ===
        (window as unknown as { __sidenote?: HTMLElement }).__sidenote,
      top: sidenote.getBoundingClientRect().top,
    };
  });
  expect(duringSelect.sameNode).toBe(true);
  expect(Math.abs(duringSelect.top - beforeSelect)).toBeLessThanOrEqual(1);

  await page.evaluate(() => {
    getSelection()!.removeAllRanges();
  });
  await expect(
    page.getByRole("button", { name: "Highlight yellow" }),
  ).toBeHidden();
  const afterClear = await page.evaluate(() => {
    const sidenote = document.querySelector<HTMLElement>(
      '.sidenote[data-id="fn:1"]',
    )!;
    return {
      sameNode:
        sidenote ===
        (window as unknown as { __sidenote?: HTMLElement }).__sidenote,
      top: sidenote.getBoundingClientRect().top,
    };
  });
  expect(afterClear.sameNode).toBe(true);
  expect(Math.abs(afterClear.top - beforeSelect)).toBeLessThanOrEqual(1);

  await page.locator('sup[id="fnref:1"] a').click();
  await expect(note).toHaveAttribute("data-flash", "");
  expect(context.pages()).toHaveLength(1);

  // Even at the narrowest margin breakpoint (1200 px) with the wide reading
  // measure (760 px), the column stays centred and the margin fits cleanly.
  await page.setViewportSize({ width: 1200, height: 900 });
  const wideLayout = await page.evaluate(() => {
    document.documentElement.style.setProperty("--measure", "760px");
    const article = document.querySelector<HTMLElement>(".article")!;
    const margin = document.querySelector<HTMLElement>(".margin")!;
    const articleRect = article.getBoundingClientRect();
    const marginRect = margin.getBoundingClientRect();
    return {
      left: articleRect.left,
      right: articleRect.right,
      viewport: document.documentElement.clientWidth,
      marginRight: marginRect.right,
    };
  });
  expect(
    Math.abs(wideLayout.left - (wideLayout.viewport - wideLayout.right)),
  ).toBeLessThanOrEqual(2);
  expect(wideLayout.marginRight).toBeLessThanOrEqual(wideLayout.viewport - 16);

  // A phone keeps the list at the end.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".sidenote")).toHaveCount(0);
  await expect(page.locator("#footnotes")).toBeVisible();
});

test("phone highlighting island and full-screen Stream Notebook flow", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const floe = article("https://example.com/mobile-stream", {
    title: "Mobile Arctic Stream",
  });
  await phone(context.request).push(floe.records);
  await addText(context.request, floe, paragraphs(12));
  await page.goto("/library");
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(1);
  await page.locator(TITLE, { hasText: "Mobile Arctic Stream" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 12.");

  // Select text -> Liquid Glass Notes Island offers swatches & Note.
  await page.evaluate(() => {
    const text = document.querySelectorAll(".prose p")[1]!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, "Paragraph 2. Sea ice forms".length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  const island = page.locator(".arctic-island");
  await expect(island).toBeVisible();
  await island.getByRole("button", { name: "Highlight sage" }).click();

  // Tap the highlight -> tap Note -> save via inline Liquid Glass composer.
  const strokeOfSage = () =>
    page.evaluate(() => {
      const ink = document.querySelector(
        '.passage-ink .arctic-ink[style*="--hl-ink-sage"]',
      );
      const rect = ink?.parentElement?.getBoundingClientRect();
      return rect ? { x: rect.left + 20, y: rect.top + rect.height / 2 } : null;
    });
  await eventually(async () => (await strokeOfSage()) !== null).toBe(true);
  const box = (await strokeOfSage())!;
  await page.mouse.click(box.x, box.y);
  await island.getByRole("button", { name: "Note", exact: true }).click();
  const inlineField = island.getByRole("textbox", { name: "Write a note" });
  await expect(inlineField).toBeFocused();
  // Simulate a 302 px on-screen keyboard and verify the jotting island tracks it.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, "height", {
      configurable: true,
      value: window.innerHeight - 302,
    });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await eventually(async () => {
    const rect = (await island.boundingBox())!;
    return Math.round(rect.y + rect.height);
  }).toBeLessThanOrEqual(844 - 302 - 8);
  await inlineField.fill("Sage reflection on sea ice.");
  await page.evaluate(() => {
    delete (window.visualViewport as unknown as { height?: number }).height;
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await island.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(island).toHaveCount(0);
  const saved = page.getByText("Saved to notebook");
  await expect(saved).toBeVisible();
  await expect(saved).toBeHidden({ timeout: 3000 });

  // Tapping the noted highlight shows the Note Card Island with Edit / Palette / Remove.
  await page.mouse.click(box.x, box.y);
  await expect(island.getByRole("region", { name: "Note" })).toContainText(
    "Sage reflection on sea ice.",
  );
  await island.getByRole("button", { name: "Close note" }).click();

  // Open full-screen pushed Stream Notebook from the phone dock.
  await page
    .getByRole("navigation", { name: "Reading controls" })
    .getByRole("button", { name: "Notes" })
    .click();
  const notebook = page.getByRole("dialog", { name: "Notebook", exact: true });
  await expect(notebook).toBeVisible();
  await expect(notebook).toContainText("Sage reflection on sea ice.");

  // Write a standalone thought with keyboard raised -> composer and message track keyboard.
  const composer = notebook.getByRole("textbox", { name: "Write a note" });
  await composer.focus();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, "height", {
      configurable: true,
      value: window.innerHeight - 302,
    });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  const composerPill = notebook.locator("[data-composer-pill]");
  await eventually(async () => {
    const rect = (await composerPill.boundingBox())!;
    return Math.round(rect.y + rect.height);
  }).toBeLessThanOrEqual(844 - 302 - 8);
  await composer.fill("Standalone article thought.");
  await notebook
    .getByRole("button", { name: "Save note", exact: true })
    .click();
  await expect(
    notebook.getByText("Standalone article thought.", { exact: true }),
  ).toBeVisible();
  // Pinned stream keeps the new message clearly above the raised composer pill.
  await eventually(async () => {
    const msg = (await notebook
      .locator(".asn-thought", { hasText: "Standalone article thought." })
      .boundingBox())!;
    const pill = (await composerPill.boundingBox())!;
    return msg.y + msg.height <= pill.y;
  }).toBe(true);
  await page.evaluate(() => {
    delete (window.visualViewport as unknown as { height?: number }).height;
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });

  // Edit the standalone thought via context menu.
  await notebook
    .getByText("Standalone article thought.", { exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const editor = notebook.getByRole("textbox", { name: "Edit note" });
  await editor.fill("Revised standalone thought.");
  await notebook
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(
    notebook.getByText("Revised standalone thought.", { exact: true }),
  ).toBeVisible();

  // Dismiss keyboard by tapping the stream backdrop, then touch long-press invokes <LiftMenuHost />.
  await notebook
    .locator("[data-stream-scroll]")
    .click({ position: { x: 195, y: 140 } });
  const thoughtCard = notebook.locator(".asn-thought", {
    hasText: "Revised standalone thought.",
  });
  // The stream follows the keyboard down. Wait for the dock to return to
  // the bottom before taking the fixed coordinates for the long press.
  await eventually(
    async () => (await composerPill.boundingBox())!.y,
  ).toBeGreaterThan(780);
  const cdp = await context.newCDPSession(page);
  await thoughtCard.click({ trial: true });
  const cardBox = (await thoughtCard.boundingBox())!;
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      {
        x: Math.round(cardBox.x + cardBox.width / 2),
        y: Math.round(cardBox.y + cardBox.height / 2),
        id: 1,
      },
    ],
  });
  const liftMenu = page.locator(".lift-menu");
  await expect(liftMenu).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await liftMenu.getByRole("menuitem", { name: "Copy", exact: true }).click();
  await expect(liftMenu).toHaveCount(0);
  await expect(page.getByText("Copied to clipboard")).toBeVisible();
  await eventually(() =>
    thoughtCard.evaluate((node) => getComputedStyle(node).visibility),
  ).toBe("visible");

  // Filter by Quotes hides the standalone thought, Reset restores both.
  await notebook
    .getByRole("button", { name: "Sort and filter notebook" })
    .click();
  await notebook.locator('[data-kind-filter="quotes"]').click();
  await expect(
    notebook.getByText("Revised standalone thought.", { exact: true }),
  ).toHaveCount(0);
  await expect(notebook).toContainText("Sage reflection on sea ice.");
  await notebook.getByRole("button", { name: "Reset" }).click();
  await notebook
    .getByRole("button", { name: "Sort and filter notebook" })
    .click();
  await expect(
    notebook.getByText("Revised standalone thought.", { exact: true }),
  ).toBeVisible();

  // Delete + Undo restores the standalone thought.
  await notebook
    .getByText("Revised standalone thought.", { exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(
    notebook.getByText("Revised standalone thought.", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    notebook.getByText("Revised standalone thought.", { exact: true }),
  ).toBeVisible();

  // Jump button closes Notebook and returns to the highlighted passage.
  await notebook.locator("[data-entry-jump]").first().click();
  await expect(notebook).toHaveCount(0);
});

test("switching highlights on a phone keeps the previous draft with its passage", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const floe = article("https://example.com/quick-notes", {
    title: "Quick notes",
  });
  await phone(context.request).push(floe.records);
  await addText(context.request, floe, paragraphs(12));
  await page.goto("/library");
  await page.locator(TITLE, { hasText: "Quick notes" }).click();
  const island = page.locator(".arctic-island");
  const first = page.locator(".prose p").nth(1);
  await first.evaluate((p) => p.scrollIntoView({ block: "center" }));
  for (const [i, colour] of ["sage", "rose"].entries()) {
    await first.evaluate((p, i) => {
      const range = document.createRange();
      range.setStart(p.firstChild!, i * 13);
      range.setEnd(p.firstChild!, i * 13 + 11);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    }, i);
    await island.getByRole("button", { name: "Highlight " + colour }).click();
    await expect(island).toBeHidden();
  }
  const pick = async (colour: string) => {
    const box = await page
      .locator('.passage-ink .arctic-ink[style*="--hl-ink-' + colour + '"]')
      .first()
      .evaluate((el) => {
        const rect = el.parentElement!.getBoundingClientRect();
        return { x: rect.left + 8, y: rect.top + rect.height / 2 };
      });
    await page.mouse.click(box.x, box.y);
  };
  await pick("sage");
  await island.getByRole("button", { name: "Note", exact: true }).click();
  await island.getByRole("textbox").fill("A draft on sage");
  await pick("rose");
  await expect(
    island.getByRole("button", { name: "Note", exact: true }),
  ).toBeVisible();
  await pick("sage");
  await expect(island.getByRole("region", { name: "Note" })).toContainText(
    "A draft on sage",
  );
});

test("resumes by paragraph across devices and queues a changed position offline", async ({
  page,
  context,
}) => {
  const ice = article("https://example.com/place", { title: "Across the ice" });
  const reading = phone(context.request, "arctic-reading");
  await phone(context.request).push(ice.records);
  await addText(context.request, ice, paragraphs(40));
  const prefix = `session/position/${ice.id}/`;
  const checkpoint = (number: number) => ({
    key: prefix + "iphone",
    value: JSON.stringify({
      index: number + 2,
      anchor: paragraphs(number).split("<p>")[number]!.replace("</p>", ""),
      fraction: 0,
      progress: 0.4,
      savedAt: Date.now(),
    }),
  });
  await reading.push([checkpoint(16)]);
  await page.goto("/library");
  const open = async () => {
    await page.locator(TITLE, { hasText: "Across the ice" }).click();
    await expect(page.locator(".prose p")).toHaveCount(40);
  };
  const at = async (n: number) =>
    expect
      .poll(() =>
        page
          .locator(".prose p")
          .nth(n - 1)
          .evaluate((node) => Math.abs(node.getBoundingClientRect().top - 64)),
      )
      .toBeLessThan(2);
  await open();
  await at(16);
  // A pull may change the next opening, but never a visible article.
  await reading.push([checkpoint(21)]);
  const pull = page.waitForResponse((r) =>
    r.url().includes("arctic-reading/sync/v3/pull"),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await pull;
  await at(16);
  await page.keyboard.press("Escape");
  await open();
  await at(21);
  await context.setOffline(true);
  await page
    .locator(".prose p")
    .nth(26)
    .evaluate((node) =>
      window.scrollBy(0, node.getBoundingClientRect().top - 64),
    );
  await at(27);
  await page.waitForTimeout(550);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  await at(27);
  await context.setOffline(false);
  await eventually(async () => {
    const record = [...(await reading.records()).values()].find((row) =>
      row.key.startsWith(prefix + "web-"),
    );
    return record && JSON.parse(record.value).anchor;
  }).toContain("Paragraph 27.");
});

test("stepping to the next article flushes a recent scroll before resetting the window", async ({
  page,
  context,
}) => {
  const first = article("https://example.com/first", { title: "First ice" });
  const next = article("https://example.com/next", {
    title: "Next ice",
    savedAt: Date.now() - 10000,
  });
  await phone(context.request).push([...first.records, ...next.records]);
  for (const item of [first, next])
    await addText(context.request, item, paragraphs(40));
  await page.goto("/library");
  await page.locator(TITLE, { hasText: "First ice" }).click();
  const place = page.locator(".prose p").nth(17);
  await place.waitFor();
  await page
    .locator(".article")
    .evaluate((el) =>
      Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}),
    );
  await place.evaluate((node) =>
    window.scrollBy(0, node.getBoundingClientRect().top - 64),
  );
  await page.keyboard.press("j");
  await expect(page.locator(".study-sheet > h1")).toHaveText("Next ice");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press("k");
  await expect(page.locator(".study-sheet > h1")).toHaveText("First ice");
  await expect
    .poll(() =>
      place.evaluate((node) => Math.abs(node.getBoundingClientRect().top - 64)),
    )
    .toBeLessThan(2);
});

test("a History-only link opens in the shelf reader without saving it", async ({
  page,
  context,
}) => {
  const item = article("https://example.com/history-only", {
    title: "Across the sound",
    saved: false,
    lastVisitedAt: 790000000,
  });
  const library = phone(context.request);
  const other = article("https://example.com/saved", {
    title: "Another story",
  });
  await library.push([...item.records, ...other.records]);
  await page.setViewportSize({ width: 390, height: 844 });
  await addText(context.request, item, paragraphs(16), { byline: "Nora Lee" });
  await page.goto("/history");
  await page.getByRole("button", { name: /Across the sound/ }).click();
  await expect(page).toHaveURL("/read/" + item.id);
  await expect(page.locator(".study-sheet .prose")).toContainText(
    "Paragraph 16.",
  );
  await expect(page.locator(".study-source")).toContainText("Nora Lee");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Article", exact: true }).click();
  await expect(page).toHaveURL("/read/" + item.id);
  await expect(page.locator(".study-source")).toContainText("Nora Lee");
  await page.getByRole("button", { name: "Find in article" }).click();
  await expect(page.locator(".article-find input")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".article-find input")).toHaveCount(0);
  await page.getByRole("button", { name: "Article actions" }).click();
  const actions = page.locator(".decision-menu");
  await expect(actions.getByText("Add to queue")).toHaveCount(0);
  expect(
    JSON.parse((await library.records()).get("library/" + item.id)!.value)
      .saved,
  ).toBe(false);
  await actions.getByRole("button", { name: "Save to library" }).click();
  await eventually(
    async () =>
      JSON.parse((await library.records()).get("library/" + item.id)!.value)
        .saved,
  ).toBe(true);
  await page.getByRole("button", { name: "Back to library" }).click();
  await expect(page).toHaveURL("/history");
});

test("a direct link without a copy keeps recovery actions and the original URL", async ({
  page,
  context,
}) => {
  const post = article("https://example.com/missing-copy", {
    title: "No copy",
  });
  await phone(context.request).push(post.records);
  await page.goto("/read/" + post.id);
  const missing = page.locator(".study-sheet .missing");
  await expect(missing.getByText(/No text:/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Find in article" }),
  ).toBeDisabled();
  await expect(
    missing.getByRole("link", { name: "Keep a copy" }),
  ).toHaveAttribute("href", "/copies?article=" + post.id);
  await page.keyboard.press("Control+k");
  await page.locator(".palette-field").fill("Dark mode");
  await page.keyboard.press("Enter");
  await expect(page.locator(".type-study")).toHaveAttribute(
    "data-colour",
    "Dark",
  );
  await expect(page.locator(".study-source a")).toHaveAttribute(
    "href",
    post.url,
  );
  await expect(page).toHaveURL("/read/" + post.id);
  await missing.getByRole("link", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL("/copies?article=" + post.id);
  await expect(page.locator(".shelf-settings")).toHaveAttribute(
    "data-colour",
    "Dark",
  );
  await page.getByRole("button", { name: "Back to article" }).click();
  await expect(page).toHaveURL("/read/" + post.id);
  await expect(missing).toBeVisible();
});
