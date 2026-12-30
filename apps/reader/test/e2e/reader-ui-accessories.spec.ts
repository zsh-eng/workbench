import type { Locator, Page } from "@playwright/test";
import {
  test,
  expect,
  openLocalBook,
  currentPages,
  nextSpread,
  openReaderTools,
  selectPassage,
  waitForReaderReady,
  turnPastCover,
  waitForSheet,
} from "./helpers/fixtures";

test("desktop shows the status prompt in the header and contents open a chapter", async ({
  page,
  localBook,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await openLocalBook(page, localBook.id);
  const accessory = page.locator("[data-reader-header-accessory]");
  await expect(
    accessory.getByRole("button", { name: "Mark as reading", exact: true }),
  ).toBeVisible();
  await page.locator('[data-reader-header="desktop"]').hover();
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  const tools = page.getByRole("complementary", {
    name: "Reader tools",
    exact: true,
  });
  const chapter = tools.getByRole("button", {
    name: /CHAPTER II\. The Pool of Tears/i,
  });
  const before = await currentPages(page);
  await chapter.click();
  await expect(chapter).toHaveAttribute("aria-current", "location");
  await expect.poll(() => currentPages(page)).not.toEqual(before);
});

test("desktop notebook highlights navigate to the marked passage", async ({ page, localBook }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await openLocalBook(page, localBook.id);
  for (let i = 0; i < 8; i++) await nextSpread(page);
  const markedPages = await currentPages(page);
  await selectPassage(page, { length: 40 });
  await page.getByRole("button", { name: "Highlight with yellow" }).click();
  const mark = page.locator('[data-reader-spread-layer="current"] [data-highlight-id]').first();
  await expect(mark).toBeVisible();
  const id = await mark.getAttribute("data-highlight-id");
  for (let i = 0; i < 3; i++) await nextSpread(page);
  await page.locator('[data-reader-header="desktop"]').hover();
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  const tools = page.getByRole("complementary", {
    name: "Reader tools",
    exact: true,
  });
  await tools.getByRole("button", { name: "Notebook", exact: true }).click();
  await tools.getByRole("button", { name: /^Go to highlight:/ }).click();
  await expect.poll(() => currentPages(page)).toEqual(markedPages);
  await expect(
    page.locator(`[data-reader-spread-layer="current"] [data-highlight-id="${id}"]`).first(),
  ).toBeVisible();
});

test.describe("mobile Reader accessories", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  test("the Design preview rates a sample without opening the library", async ({ page }) => {
    await page.goto("/design/frame/chrome?state=finish");
    const card = page.locator("[data-reader-status-prompt]");
    await card.getByRole("button", { name: "Mark as finished" }).tap();
    const score = card.getByRole("button", { name: "4 stars" });
    await score.tap();
    await expect(score).toHaveAttribute("aria-pressed", "true");
    await card.getByRole("button", { name: "Back to library" }).tap();
    await expect(card).toHaveCount(0);
    await expect(page).toHaveURL(/design\/frame\/chrome/);
  });

  test("confirms reading at the prompt without a second toast", async ({ page, localBook }) => {
    await openLocalBook(page, localBook.id);
    const prompt = page.locator("[data-reader-status-prompt]");
    await prompt.getByRole("button", { name: "Mark as reading" }).tap();
    await expect(prompt.getByRole("status")).toHaveText("Reading");
    await expect(page.locator(".lift-toast")).toHaveCount(0);
    await expect(prompt).toHaveCount(0);
    await page.reload();
    await waitForReaderReady(page);
    await expect(page.getByRole("button", { name: "Mark as reading" })).toHaveCount(0);
  });
  test("the quick menu updates status and opens the shared rating tray", async ({
    page,
    localBook,
  }) => {
    await openLocalBook(page, localBook.id);
    await expect(page.getByRole("button", { name: "Mark as reading", exact: true })).toBeVisible();
    await turnPastCover(page);
    await page.touchscreen.tap(195, 350);
    const tools = await openReaderTools(page);
    const trigger = tools.getByRole("button", { name: /Reading status/ });
    await trigger.tap();
    const menu = page.getByRole("menu", { name: /^Reading status:/ });
    await menu.getByRole("menuitemradio", { name: "Finished" }).tap();
    await expect(menu).toBeHidden();
    await expect(trigger).toHaveAccessibleName("Reading status: Finished");
    await trigger.tap();
    await expect(menu.getByRole("menuitemradio", { name: "Finished" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await menu.getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = await waitForSheet(page, "Your rating");
    const cover = tray.locator("img");
    await expect(cover).toBeVisible();
    await expect
      .poll(() =>
        cover.evaluate(
          (img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0,
        ),
      )
      .toBe(true);
    const four = tray.getByRole("button", { name: "4 stars" });
    await four.tap();
    await expect(four).toHaveAttribute("aria-pressed", "true");
    await tray.getByRole("button", { name: "Back to reader tools" }).tap();
    await expect(tray).toBeHidden();
    await expect(trigger).toHaveAccessibleName("Reading status: Finished");
    await trigger.tap();
    await menu.getByRole("menuitem", { name: "Edit rating…" }).tap();
    await waitForSheet(page, "Your rating");
    await expect(four).toHaveAttribute("aria-pressed", "true");
    await tray.getByRole("button", { name: "Clear rating" }).tap();
    await expect(four).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".lift-toast")).toHaveCount(0);
  });
});

/** The account's other device, whose place a sync brings in. */
function nameTestTablet(page: Page) {
  return page.route("**/api/devices", (route) =>
    route.fulfill({
      json: {
        devices: [{ clientId: "test-tablet", deviceName: "Test tablet" }],
      },
    }),
  );
}

function saveTabletPlace(
  page: Page,
  bookId: string,
  place: {
    currentSpineIndex: number;
    scrollProgress: number;
    lastRead: number;
  },
) {
  return page.evaluate(
    async ({ bookId, place }) => {
      const path = "/src/lib/db.ts";
      const { upsertReadingCheckpoint } = await import(path);
      await upsertReadingCheckpoint({
        bookId,
        deviceId: "test-tablet",
        ...place,
      });
    },
    { bookId, place },
  );
}

for (const mobile of [false, true]) {
  test.describe(`Reader handoff accessory (${mobile ? "mobile" : "desktop"})`, () => {
    test.use({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 850 },
      hasTouch: mobile,
      isMobile: mobile,
      // Another device's place arrives by sync, which needs an account.
      signedIn: true,
    });
    test("a newer place already on disk resumes once and Undo returns to this device", async ({
      page,
      localBook,
    }) => {
      await nameTestTablet(page);
      await saveTabletPlace(page, localBook.id, {
        currentSpineIndex: 4,
        scrollProgress: 50,
        lastRead: Date.now() - 1000,
      });
      await openLocalBook(page, localBook.id);
      const bar = page.locator(".lift-toast");
      await expect(bar).toContainText("Resumed from your tablet");
      const artwork = bar.locator(".handoff-device img");
      await expect(artwork).toBeVisible();
      await expect(artwork).toHaveJSProperty("naturalWidth", 128 * 36);
      expect((await currentPages(page))[0]).not.toBe("1");
      await nextSpread(page);
      await expect(bar).toContainText("Resumed from your tablet");
      await bar.getByRole("button", { name: "Undo" }).click();
      await expect.poll(async () => (await currentPages(page))[0]).toBe("1");
      await expect(bar).toHaveCount(0);
    });
    test("continue reading jumps to the other device's position", async ({ page, localBook }) => {
      await nameTestTablet(page);
      await openLocalBook(page, localBook.id);
      await saveTabletPlace(page, localBook.id, {
        currentSpineIndex: 4,
        scrollProgress: 50,
        lastRead: Date.now() + 1000,
      });
      const bar = page.locator(".lift-toast");
      const action = bar.getByRole("button", { name: "Continue" });
      await expect(bar).toContainText(/Page \d+ on your tablet/);
      const before = await currentPages(page);
      expect(before[0]).toBe("1");
      await action.click();
      await expect.poll(() => currentPages(page)).not.toEqual(before);
      await expect(action).toHaveCount(0);
      if (mobile) return;
      // A newly synced checkpoint can be behind the current reading position.
      await saveTabletPlace(page, localBook.id, {
        currentSpineIndex: 0,
        scrollProgress: 0,
        lastRead: Date.now() + 2000,
      });
      await expect(bar).toContainText("Page 1 on your tablet");
      await action.click();
      await expect.poll(async () => (await currentPages(page))[0]).toBe("1");
      await expect(action).toHaveCount(0);
      await expect(
        page
          .locator("[data-reader-header-accessory]")
          .getByRole("button", { name: "Mark as reading", exact: true }),
      ).toBeVisible();
    });
  });
}

test.describe("desktop handoff prompt under a pointer", () => {
  test.use({ viewport: { width: 1280, height: 850 }, signedIn: true });
  // A pointer on its way to the prompt crosses the bottom rail and the
  // footer, which show and hide the chrome on hover.
  test("holds still while the pointer crosses the footer to it", async ({ page, localBook }) => {
    await nameTestTablet(page);
    await openLocalBook(page, localBook.id);
    await page.mouse.move(640, 400);
    await saveTabletPlace(page, localBook.id, {
      currentSpineIndex: 4,
      scrollProgress: 50,
      lastRead: Date.now() + 1000,
    });
    const bar = page.locator(".lift-toast");
    const action = bar.getByRole("button", { name: "Continue" });
    await expect(bar).toContainText(/Page \d+ on your tablet/);
    const target = (await bar.textContent())!.match(/Page (\d+)/)![1];
    const header = page.locator('[data-reader-header="desktop"]');
    const before = await restingBox(action);
    // Every frame from here to the click, so a move that settles back counts.
    const frames = await action.evaluateHandle((element) => {
      const tops: number[] = [];
      const lefts: number[] = [];
      let running = true;
      const sample = () => {
        if (!running) return;
        const box = element.getBoundingClientRect();
        tops.push(box.top);
        lefts.push(box.left);
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      return {
        stop: () => {
          running = false;
          return { tops, lefts };
        },
      };
    });

    // Down from the page into the footer, to the left of the prompt.
    await page.mouse.move(240, 830, { steps: 24 });
    await expect(header).toHaveCSS("opacity", "1");
    expectSameBox(await restingBox(action), before);
    // Up through the footer onto the prompt. Off the footer, the chrome's
    // hide delay runs out and the header fades.
    const aim = {
      x: before.x + before.width / 2,
      y: before.y + before.height / 2,
    };
    await page.mouse.move(aim.x, aim.y, { steps: 16 });
    expectSameBox(await restingBox(action), before);

    const { tops, lefts } = await frames.evaluate((sampler) => sampler.stop());
    expect(tops.length).toBeGreaterThan(10);
    for (const values of [tops, lefts])
      expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.5);

    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => currentPages(page)).toContain(target);
    await expect(action).toHaveCount(0);
  });
});

type Box = { x: number; y: number; width: number; height: number };

/** The element's box once it has held still for ten frames. */
function restingBox(locator: Locator): Promise<Box> {
  return locator.evaluate(async (element) => {
    let last = "";
    for (let still = 0; still < 10;) {
      await new Promise(requestAnimationFrame);
      const { x, y, width, height } = element.getBoundingClientRect();
      const box = JSON.stringify({ x, y, width, height });
      still = box === last ? still + 1 : 0;
      last = box;
    }
    return JSON.parse(last) as Box;
  });
}

function expectSameBox(box: Box, expected: Box) {
  for (const key of ["x", "y", "width", "height"] as const)
    expect(Math.abs(box[key] - expected[key]), key).toBeLessThan(0.5);
}

test("desktop status keeps the top toolbar visible until dismissed or saved", async ({
  page,
  localBook,
}) => {
  await page.setViewportSize({ width: 960, height: 850 });
  await openLocalBook(page, localBook.id);
  const header = page.locator('[data-reader-header="desktop"]');
  const accessory = header.locator("[data-reader-header-accessory]");
  const readStatus = () =>
    page.evaluate(async (bookId) => {
      const path = "/src/lib/db.ts";
      const { getReadingStatus } = await import(path);
      return getReadingStatus(bookId);
    }, localBook.id);
  const start = accessory.getByRole("button", {
    name: "Mark as reading",
    exact: true,
  });
  await expect(start).toBeVisible();
  await page.mouse.move(480, 400);
  await page.keyboard.press("Escape");
  await expect(header).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-reader-footer]")).toHaveCount(0);
  await accessory
    .getByRole("button", { name: "Dismiss reading status prompt", exact: true })
    .click();
  await page.mouse.move(480, 400);
  await expect(header).toHaveCSS("opacity", "0");
  expect(await readStatus()).toBeNull();
  await page.reload();
  await waitForReaderReady(page);
  await expect(start).toBeVisible();
  await start.click();
  const toast = page.locator(".lift-toast").filter({ hasText: "Changed status to Reading." });
  await expect(toast).toBeVisible();
  await expect.poll(readStatus).toBe("reading");
  await expect(accessory).toHaveCount(0);
  await page.mouse.move(480, 400);
  await expect(header).toHaveCSS("opacity", "0");
  await page.reload();
  await waitForReaderReady(page);
  await expect(accessory).toHaveCount(0);
});

// Opened on desktop and finished on a phone, so the prompt survives a resize.
test("offers to finish at the last page", async ({ page, localBook }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 850 });
  // The last star in a fractional import has both a gray base and a gold tip.
  await page.evaluate(async (readerId) => {
    const path = "/src/data/journal.ts";
    const journal = await import(path);
    if (journal.accountHistory) throw new Error("Expected a local guest fixture");
    const work = {
      id: "finish",
      readerId,
      title: "Alice",
      author: "Lewis Carroll",
      libby: [],
      cover: null,
      goodreads: { shelf: "read", rating: 4.25, review: "", dateRead: null },
    };
    await journal.replaceHistory(
      new File([JSON.stringify({ version: 1, books: [work] })], "History.json"),
    );
  }, localBook.id);
  await openLocalBook(page, localBook.id);
  await page
    .getByRole("button", {
      name: "Dismiss reading status prompt",
      exact: true,
    })
    .click();
  await page.mouse.move(600, 20);
  await page.getByRole("button", { name: "Open reader tools", exact: true }).click();
  await page.getByRole("button", { name: /CHAPTER XII\./i }).click();
  await page
    .getByRole("navigation", { name: "Reader tools" })
    .getByRole("button", { name: "Close reader tools", exact: true })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  await waitForReaderReady(page);
  const finish = page.getByRole("button", {
    name: "Mark as finished",
    exact: true,
  });
  await expect(finish).toHaveCount(0);
  for (let turn = 0; turn < 60 && !(await finish.isVisible()); turn++) {
    await nextSpread(page);
  }
  await expect(finish).toBeVisible();
  await expect(page.locator("[data-reader-status-prompt]")).toContainText("Mark as finished");
  const readStatus = () =>
    page.evaluate(async (id) => {
      const path = "/src/lib/db.ts";
      return (await import(path)).getReadingStatus(id);
    }, localBook.id);
  expect(await readStatus()).toBeNull();
  await finish.click();
  await expect.poll(readStatus).toBe("finished");
  const review = page.locator("[data-reader-status-prompt]");
  await expect(review.getByRole("status")).toHaveText("Finished");
  await expect(page.locator(".lift-toast")).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(review.getByRole("button", { name: "Back to library" })).toBeInViewport();
  await expect.poll(() => review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(review.getByText("4.25 on Goodreads")).toBeVisible();
  const fifth = review.getByRole("button", { name: "5 stars" });
  await expect(fifth.locator(".rating-fill")).toHaveCSS("clip-path", "inset(0px 75% 0px 0px)");
  await expect(fifth.locator(".rating-star")).toHaveCSS("filter", "none");
  // Start a drag and hold it past the normal eight-second dismissal.
  const firstStar = review.getByRole("button", { name: "1 star" });
  const thirdStar = review.getByRole("button", { name: "3 stars" });
  const secondStar = review.getByRole("button", { name: "2 stars" });
  await secondStar.click();
  await expect(secondStar).toHaveAttribute("aria-pressed", "true");
  await firstStar.hover();
  await page.mouse.down();
  await thirdStar.hover();
  await expect(thirdStar).toHaveAttribute("data-preview", "");
  await page.waitForTimeout(8100);
  await expect(thirdStar).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const path = "/src/lib/db.ts";
        return (await (await import(path)).getBook(id))?.rating;
      }, localBook.id),
    )
    .toBe(3);
  await expect(finish).toHaveCount(0);
  await review.getByRole("button", { name: "Back to library", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await openLocalBook(page, localBook.id);
  await waitForReaderReady(page);
  await expect(finish).toHaveCount(0);
  expect(await readStatus()).toBe("finished");
});
