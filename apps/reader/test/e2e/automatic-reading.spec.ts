import { type Page } from "@playwright/test";
import { test, expect, nextSpread, openLocalBook } from "./helpers/fixtures";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function read(page: Page) {
  await page.clock.fastForward(31_000);
  await nextSpread(page);
}

async function status(page: Page, bookId: string) {
  return page.evaluate(async (id) => {
    const path = "/src/lib/db.ts";
    return (await import(path)).getReadingStatus(id);
  }, bookId);
}

for (const prior of [null, "want-to-read"] as const) {
  test(
    "reading starts once and Undo restores " + (prior ?? "an unset status"),
    async ({ page, localBook }) => {
      if (prior)
        await page.evaluate(async (id) => {
          const path = "/src/lib/db.ts";
          await (await import(path)).setReadingStatus(id, "want-to-read");
        }, localBook.id);
      // Browser page transitions use a real timeline. Only fast-forward dwell time.
      await page.addInitScript(() =>
        localStorage.setItem(
          "epub-reader-settings",
          JSON.stringify({ pageAnimationsEnabled: false }),
        ),
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.clock.install();
      await openLocalBook(page, localBook.id);
      for (let i = 0; i < 9; i++) await nextSpread(page);
      await read(page);
      expect(await status(page, localBook.id)).toBe(prior);
      await read(page);
      const card = page.locator("[data-automatic]");
      await expect(card.getByRole("status")).toHaveText("Reading");
      await expect(card.locator("canvas[data-painted]")).toBeVisible();
      expect(await status(page, localBook.id)).toBe("reading");
      const title = card.locator(".reading-book-title");
      const width = await title.evaluate((el) => el.clientWidth);
      await card.getByRole("button", { name: "Undo" }).tap();
      await expect(card.getByRole("status")).toHaveText(prior ? "Want to read" : "Status cleared");
      expect(await title.evaluate((el) => el.clientWidth)).toBe(width);
      await read(page);
      await read(page);
      await expect(card).toHaveCount(0);
      expect(await status(page, localBook.id)).toBe(prior);
    },
  );
}

test("stale Undo respects a newer decision and only one tab starts reading", async ({
  page,
  context,
  localBook,
}) => {
  const other = await context.newPage();
  await other.goto("/");
  const start = (tab: Page) =>
    tab.evaluate(async (id) => {
      const path = "/src/lib/db.ts";
      return (await import(path)).startReadingIfEligible(id);
    }, localBook.id);
  const events = (await Promise.all([start(page), start(other)])).filter(Boolean);
  expect(events).toHaveLength(1);
  await other.evaluate(async (id) => {
    const path = "/src/lib/db.ts";
    await (await import(path)).setReadingStatus(id, "finished");
  }, localBook.id);
  expect(
    await page.evaluate(
      async ({ id, event }) => {
        const path = "/src/lib/db.ts";
        return (await import(path)).undoReadingStart(id, event);
      },
      { id: localBook.id, event: events[0].id },
    ),
  ).toBe(false);
  expect(await start(page)).toBeUndefined();
  expect(await status(page, localBook.id)).toBe("finished");
});

test("the whole book is tappable and long titles truncate without moving the text", async ({
  page,
  localBook,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.evaluate(async (id) => {
    const path = "/src/lib/db.ts";
    const { db } = await import(path);
    await db.books.update(id, { title: "A very long title ".repeat(16) });
  }, localBook.id);
  await openLocalBook(page, localBook.id);
  const card = page.locator("[data-reader-status-prompt]");
  const title = card.locator(".reading-book-title");
  await expect(card.locator("canvas[data-painted]")).toBeVisible();
  await expect
    .poll(() =>
      title.evaluate(
        (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis",
      ),
    )
    .toBe(true);
  const before = await title.boundingBox();
  await card.locator(".reading-action").tap({ position: { x: 35, y: 35 } });
  await expect(card.getByRole("status")).toHaveText("Reading");
  await page.waitForTimeout(650);
  expect((await title.boundingBox())?.x).toBeCloseTo(before!.x, 0);
});
