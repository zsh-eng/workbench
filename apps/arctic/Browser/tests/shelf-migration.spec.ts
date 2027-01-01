import { expect, test } from "@playwright/test";
import { addText, article, paragraphs, phone, signUp, TITLE } from "./phone";

test.use({ browserName: "webkit", hasTouch: true });

// Publisher images as sites serve them: an og:image, a square one, a site
// icon given as the og:image, and one that is gone.
const svg = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#9ab"/></svg>`;
const image = (name: string) => `https://images.example/${name}`;

const links = [
  { title: "A floe at dawn", image: image("og/floe.jpg") },
  { title: "Harbour towns, revisited", image: image("og/harbour.jpg") },
  { title: "Notes on school lunches", subtitle: "What a canteen knows." },
  { title: "Quiet databases" },
  { title: "Paper maps" },
  { title: "The long walk" },
  { title: "Sea ice, again" },
  { title: "Cold storage", subtitle: "Why it matters more than ever." },
  { title: "A square picture", image: image("square/1.jpg") },
  { title: "A gone picture", image: image("gone/1.jpg") },
  { title: "An icon only", image: image("icon/1.png") },
  { title: "Tundra in winter", image: image("og/tundra.jpg") },
].map((link, index, all) =>
  article(`https://example.com/${index}`, {
    ...link,
    savedAt: Date.UTC(2026, 9, 1) + (all.length - index) * 60_000,
  }),
);
const [lead] = links;

test.beforeEach(async ({ context }) => {
  await context.route("https://images.example/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/gone/")) return route.fulfill({ status: 404 });
    // A site's icon, as a PNG of 64 × 64.
    if (path.startsWith("/icon/"))
      return route.fulfill({ path: "public/icon-64.png" });
    const [width, height] = path.startsWith("/square/")
      ? [800, 800]
      : [1200, 630];
    return route.fulfill({
      contentType: "image/svg+xml",
      body: svg(width, height),
    });
  });
  await signUp(context);
  await phone(context.request).push(links.flatMap((link) => link.records));
  await addText(context.request, lead!, paragraphs(12));
});

for (const layout of ["magazine", "cards", "list"]) {
  test(`A previous ${layout} preference opens the shelf on an iPad`, async ({
    page,
  }) => {
    await page.addInitScript(
      (value) =>
        localStorage.setItem(
          "arctic:settings",
          JSON.stringify({ layout: value }),
        ),
      layout,
    );
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto("/library");
    await expect(page.locator(TITLE)).toHaveCount(links.length);
    const cover = page
      .locator(".shelf-row")
      .filter({ hasText: "A floe at dawn" })
      .locator(".shelf-thumb");
    await expect(cover.locator("img[data-loaded]")).toBeVisible();
    for (const [width, height] of [
      [1420, 980],
      [768, 1024],
      [600, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width: width!, height: height! });
      await expect(page.locator(".shelf-main .shelf-row")).toHaveCount(
        links.length,
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await expect(cover.locator("img[data-loaded]")).toBeVisible();
    }
    const row = (title: string) =>
      page.locator(".shelf-row").filter({ hasText: title });
    for (const title of [
      "A square picture",
      "A gone picture",
      "An icon only",
    ]) {
      await row(title).scrollIntoViewIfNeeded();
      if (title === "A square picture")
        await expect(row(title).locator("img[data-loaded]")).toBeVisible();
      else await expect(row(title).locator(".shelf-thumb")).toHaveCount(0);
    }
    await cover.tap();
    await expect(page.locator(".study-sheet .prose")).toContainText(
      "Paragraph 12.",
    );
    await page.goBack();
    await expect(page.locator(".shelf-main")).toBeVisible();
  });
}
