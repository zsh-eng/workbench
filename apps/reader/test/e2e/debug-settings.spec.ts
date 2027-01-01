import { test, expect, openAccountMenu, openLocalBook, turnPastCover } from "./helpers/fixtures";

// The phone is the primary device; desktop differs only in how the Reader
// chrome is revealed, which the chrome specs cover.
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test("persists the switch and gates navigation, Reader tools, and diagnostic routes", async ({
  page,
  localBook,
}) => {
  await page.goto("/settings");
  const toggle = page.getByRole("switch", { name: "Debug mode" });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("reader-debug-enabled-v1"))).toBe("false");

  await page.goto("/");
  let menu = await openAccountMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Debug tools" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Settings" }).click();
  await expect(toggle).not.toBeChecked();

  for (const path of [
    "/debug",
    "/debug/reading-prompts",
    "/reader-traces",
    `/debug/reader/${localBook.id}`,
    "/diagnostics/reader",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Debug mode is off" })).toBeVisible();
    await page.getByRole("link", { name: "Open settings" }).click();
    await expect(toggle).not.toBeChecked();
  }

  await openLocalBook(page, localBook.id);
  await turnPastCover(page);
  await page.touchscreen.tap(195, 422);
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  await expect(page.getByRole("button", { name: /copy debug dump/i })).toHaveCount(0);

  await page.goto("/settings");
  await toggle.check();
  await page.reload();
  await expect(toggle).toBeChecked();
  await page.goto("/");
  menu = await openAccountMenu(page);
  await menu.getByRole("menuitem", { name: "Debug tools" }).click();
  await page.getByRole("link", { name: /^Performance/ }).click();
  await expect(page.getByRole("switch", { name: "Record reader traces" })).toBeVisible();

  await openLocalBook(page, localBook.id);
  await turnPastCover(page);
  await page.touchscreen.tap(195, 422);
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  await expect(page.getByRole("button", { name: /copy debug dump/i })).toBeVisible();
});

test("Debug tools opens the Design pages", async ({ page }) => {
  await page.goto("/debug");
  await page.getByRole("link", { name: /^Design\s*Reader’s parts/ }).click();
  await expect(page).toHaveURL(/\/design$/);
  await expect(page).toHaveTitle("Parts · Reader design");
});

test("sample prompts reset on replay and never change the library", async ({ page, localBook }) => {
  await page.goto("/debug");
  await page.getByRole("link", { name: /^Reading prompts/ }).tap();
  const card = page.locator("[data-reader-status-prompt]");
  const tap = (name: string) => page.getByRole("button", { name, exact: true }).tap();
  await expect(card).toHaveCount(4);
  const readRating = () =>
    page.evaluate(async (id) => {
      const path = "/src/lib/db.ts";
      return (await import(path)).getBookRating(id);
    }, localBook.id);
  const before = await readRating();
  await tap("Status");
  await tap("New");
  await expect(card).toContainText("Not set");
  await tap("Return");
  await expect(card).toContainText("Did not finish");
  await tap("Question");
  await tap("Not now");
  await expect(card).toHaveCount(0);
  await tap("Replay prompt");
  await tap("Mark as reading");
  await expect(card.getByRole("status")).toHaveText("Reading");
  await tap("Last page");
  await tap("Mark as finished");
  await tap("4 stars");
  const score = card.getByRole("button", { name: "4 stars" });
  await expect(score).toHaveAttribute("aria-pressed", "true");
  await tap("Replay prompt");
  await tap("Mark as finished");
  await expect(score).toHaveAttribute("aria-pressed", "false");
  expect(await readRating()).toBe(before);
  await openLocalBook(page, localBook.id);
  await expect(page.getByRole("button", { name: "Mark as reading" })).toBeVisible();
});

test("Cover & Undo previews a library book without recording a status change", async ({
  page,
  localBook,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/debug/reading-prompts");
  const tap = (name: string) => page.getByRole("button", { name, exact: true }).tap();
  await tap("Cover & Undo");
  const history = () =>
    page.evaluate(async (id) => {
      const path = "/src/lib/db.ts";
      return (await import(path)).getReadingHistory(id);
    }, localBook.id);
  const before = await history();
  await page.getByRole("combobox", { name: "Preview book" }).selectOption(localBook.id);
  const cover = page.getByRole("img", { name: /Alice.*Wonderland/ });
  const pixels = () => cover.evaluate((node: HTMLCanvasElement) => node.toDataURL());
  await expect(page.getByRole("button", { name: "Mark as reading" })).toBeEnabled();
  await expect(cover).toBeVisible();
  await expect
    .poll(() =>
      cover.evaluate(
        (node: HTMLCanvasElement) =>
          node.getContext("2d")!.getImageData(node.width / 2, node.height / 2, 1, 1).data[3],
      ),
    )
    .toBeGreaterThan(0);
  const closed = await pixels();
  await tap("Simulate reading");
  await expect(page.getByRole("status")).toContainText("Marked as reading");
  await expect.poll(async () => (await pixels()) !== closed).toBe(true);
  await tap("Undo");
  await expect.poll(async () => (await pixels()) === closed).toBe(true);
  await expect(page.getByRole("status")).toContainText("Want to read");
  expect(await history()).toEqual(before);
  await tap("Back to reading prompts");
  await expect(page.locator("[data-reader-status-prompt]")).toHaveCount(4);
});

test("bindings match the imported cover and use the Reader stamp for a bare EPUB", async ({
  page,
}) => {
  await page.goto("/");
  const { olive, navy, bare } = await page.evaluate(async () => {
    const service = "/src/lib/book-service.ts";
    const arrivals = "/src/features/design/screens/frame/arrivals.ts";
    const books = "/src/features/design/screens/frame/books.ts";
    const { addBookFromFile } = await import(service);
    const { arrivingBooks } = await import(arrivals);
    const { sampleEpub, SAMPLE_TEXTS } = await import(books);
    const [walden, moby] = await arrivingBooks(["walden", "moby"]);
    const epub = sampleEpub(SAMPLE_TEXTS[0], { title: "Plain edition", author: "Thoreau" });
    return {
      olive: (await addBookFromFile(walden)).id,
      navy: (await addBookFromFile(moby)).id,
      bare: (await addBookFromFile(new File([epub], "plain.epub", { type: epub.type }))).id,
    };
  });
  await page.goto("/debug/reading-prompts");
  await page.getByRole("button", { name: "Cover & Undo" }).tap();
  const select = async (id: string) => {
    await page.getByRole("combobox", { name: "Preview book" }).selectOption(id);
    await expect(page.getByRole("button", { name: "Mark as reading" })).toBeEnabled();
  };
  const hero = page.locator('canvas[role="img"]');
  const pixel = (x: number, y: number) =>
    hero.evaluate(
      (node: HTMLCanvasElement, point) => {
        const [r, g, b] = node
          .getContext("2d")!
          .getImageData(node.width * point.x, node.height * point.y, 1, 1).data;
        return { r: r!, g: g!, b: b! };
      },
      { x, y },
    );
  // In the closed pose the middle of the spine is left of the publisher's artwork.
  const spine = () => pixel(0.25, 0.4);
  await select(olive);
  const green = await spine();
  expect(green.g).toBeGreaterThan(green.b + 12);
  await select(navy);
  const blue = await spine();
  expect(blue.b).toBeGreaterThan(blue.r + 12);

  const closed = () => hero.evaluate((node: HTMLCanvasElement) => node.toDataURL());
  await select("no-cover");
  const stamped = await closed();
  await select(bare);
  await expect(hero).toHaveAccessibleName(/Plain edition/);
  expect(await closed()).toBe(stamped);
  // Reader’s vermilion dot beside the pilcrow, well above the ribbon.
  const dot = await pixel(0.639, 0.553);
  expect(dot.r).toBeGreaterThan(Math.max(dot.g, dot.b) + 100);
  await page.getByRole("button", { name: "Mark as reading" }).tap();
  await expect(page.getByRole("status")).toContainText("Plain edition");
});

test("the binding follows the jacket and the ribbon stays inside every pose", async ({ page }) => {
  await page.goto("/");
  const results = await page.evaluate(async () => {
    const module = "/src/features/reader/volume/bind.ts";
    const { bind, lastFrame } = await import(module);
    const hero = document.createElement("canvas");
    const size = (hero.width = hero.height = 256);
    const ctx = hero.getContext("2d", { willReadFrequently: true })!;
    const results = [];
    for (const ratio of [0.4, 0.66, 1, 1.5]) {
      const art = document.createElement("canvas");
      art.height = 400;
      art.width = 400 * ratio;
      const ink = art.getContext("2d")!;
      ink.fillStyle = "#006fb0";
      ink.fillRect(0, 0, art.width, art.height);
      const paint = await bind(
        { title: "Shapes", author: "Reader", cover: art.toDataURL() },
        false,
      );
      let width = 0,
        height = 0;
      const clipped: number[] = [];
      for (let i = 0; i <= lastFrame; i++) {
        paint(hero, i);
        const pixels = ctx.getImageData(0, 0, size, size).data;
        const solid = (x: number, y: number) => pixels[4 * (y * size + x) + 3]! > 128;
        for (let n = 0; n < size; n++) {
          if (i === 0) {
            if (solid(n, size / 2)) width++;
            if (solid(size / 2, n)) height++;
          }
          if (solid(0, n) || solid(size - 1, n) || solid(n, 0) || solid(n, size - 1))
            clipped.push(i);
        }
      }
      results.push({ ratio, width, height, clipped: [...new Set(clipped)] });
    }
    return results;
  });
  for (const result of results) {
    expect(result.clipped, JSON.stringify(result)).toEqual([]);
    // The profile includes the curved spine, page block and perspective.
    expect(
      Math.abs(result.width / result.height / result.ratio - 1),
      JSON.stringify(result),
    ).toBeLessThan(0.3);
  }
});

test("miniatures replay on request and respect reduced motion", async ({ page }) => {
  await page.goto("/debug/reading-prompts");
  await page.getByRole("link", { name: "Miniatures" }).tap();
  const img = page.getByRole("button", { name: "Play again" }).locator("img[data-ready]");
  await expect(img).toBeVisible();
  await page.getByRole("button", { name: "Notebook", exact: true }).tap();
  await expect(img).toHaveAttribute("src", /miniature-notes/);
  await expect(img).toHaveCSS("animation-name", /miniature-column/);
  await page.getByRole("button", { name: "Replay animation" }).tap();
  await expect.poll(() => img.evaluate((node) => node.getAnimations().length)).toBe(2);
  await expect(img).toHaveCSS("animation-duration", "0.15s, 0.9s");
  await page.getByRole("button", { name: "Sessions", exact: true }).tap();
  await expect(img).toHaveAttribute("src", /miniature-sessions/);
  await expect(img).toHaveCSS("animation-duration", "0.2s, 1.2s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(img).toHaveCSS("animation-name", "none");
});
