import { test } from "./helpers/profile-test";
import {
  expect,
  openLocalBook,
  currentPages,
  nextSpread,
  waitForReaderReady,
  SAMPLE_BOOK_TITLE,
} from "./helpers/fixtures";
import { REMOTE_DEVICE_ID } from "./helpers/mock-api";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, signedIn: true });
test("sync in Library, resume, Undo and return by the right ribbon", async ({
  page,
  localBook,
  remote,
}, info) => {
  const bookId = localBook.id;
  await page.evaluate(async (bookId) => {
    const path = "/src/lib/db.ts";
    const { upsertCurrentDeviceReadingCheckpoint } = await import(path);
    await upsertCurrentDeviceReadingCheckpoint({
      bookId,
      currentSpineIndex: 2,
      scrollProgress: 20,
      lastRead: Date.now() - 20000,
    });
  }, bookId);
  const id = "resume:" + REMOTE_DEVICE_ID + ":" + bookId;
  const lastRead = Date.now() - 1000;
  remote.enqueue({
    key: JSON.stringify(["readingCheckpoints", id]),
    value: JSON.stringify({
      id,
      deviceId: REMOTE_DEVICE_ID,
      bookId,
      currentSpineIndex: 4,
      scrollProgress: 20,
      lastRead,
      isDeleted: false,
    }),
    isDeleted: false,
    schemaVersion: 1,
    hlc: { wallTimeMs: lastRead, counter: 0 },
  });
  await page.evaluate(async () => {
    const path = "/src/lib/sync-service.ts";
    const { syncService } = await import(path);
    syncService.controller.requestSync();
  });
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const path = "/src/lib/sync-v2/db.ts";
        const { syncV2Db } = await import(path);
        return (await syncV2Db.readingCheckpoints.get(id))?.lastRead;
      }, id),
    )
    .toBe(lastRead);
  await page.getByRole("heading", { name: SAMPLE_BOOK_TITLE }).tap();
  await waitForReaderReady(page);
  const bar = page.locator(".lift-toast");
  await expect(bar).toContainText("Resumed from your iPhone");
  await expect(bar.locator(".handoff-device img")).toBeVisible();
  await bar.locator(".handoff-device img").evaluate(async (img) => {
    await Promise.all(img.getAnimations().map((a) => a.finished));
  });
  const resumed = await currentPages(page);
  await page.screenshot({ path: info.outputPath("resume.png") });
  await bar.locator(".lift-toast-words").tap();
  await bar.getByRole("button", { name: "Undo" }).tap();
  await expect.poll(() => currentPages(page)).not.toEqual(resumed);
  const ribbon = page.locator(".reader-return");
  await expect(ribbon).toBeVisible();
  await expect(ribbon).toHaveAttribute("data-side", "right");
  await expect(ribbon).toContainText("Back to p. " + resumed[0]);
  await ribbon.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
    el.setAttribute("data-tested", "");
  });
  await page.screenshot({ path: info.outputPath("return.png") });
  await page.touchscreen.tap(195, 350);
  await expect(ribbon).toBeHidden();
  await page.touchscreen.tap(195, 350);
  await expect(ribbon).toBeVisible();
  await expect(ribbon).toHaveAttribute("data-tested", "");
  expect(await ribbon.evaluate((el) => el.getAnimations().length)).toBe(0);
  await ribbon.tap();
  await expect.poll(() => currentPages(page)).toEqual(resumed);
  await expect(ribbon).toHaveAttribute("data-side", "left");
  await nextSpread(page);
  await expect(ribbon).toBeVisible();
  await nextSpread(page);
  await expect(ribbon).toHaveCount(0);
});

for (const scroll of [false, true]) {
  test(
    "a late place never moves the page and expires after reading in " +
      (scroll ? "scroll" : "page") +
      " mode",
    async ({ page, localBook }) => {
      if (scroll)
        await page.evaluate(() => localStorage.setItem("reader-reading-mode-v1", "scroll"));
      await page.evaluate(async (bookId) => {
        const path = "/src/lib/db.ts";
        const { upsertCurrentDeviceReadingCheckpoint } = await import(path);
        await upsertCurrentDeviceReadingCheckpoint({
          bookId,
          currentSpineIndex: 4,
          scrollProgress: 5,
          lastRead: Date.now() - 20000,
        });
      }, localBook.id);
      if (scroll) await page.goto("/reader/" + localBook.id);
      else await openLocalBook(page, localBook.id);
      const stage = page.locator('[data-reader-scroll-stage="settled"]');
      if (scroll) await expect(stage).toBeVisible();
      // Earlier chapters can finish paginating after the first paint. An
      // unchanged passage can legitimately acquire a different page number.
      const passage = page
        .locator('[data-reader-spread-layer="current"] [data-reader-page-content]')
        .first();
      const position = () => (scroll ? stage.evaluate((el) => el.scrollTop) : passage.innerText());
      const before = await position();
      await page.evaluate(async (bookId) => {
        const path = "/src/lib/db.ts";
        const { upsertReadingCheckpoint } = await import(path);
        await upsertReadingCheckpoint({
          bookId,
          deviceId: "remote-test-device",
          currentSpineIndex: 6,
          scrollProgress: 20,
          lastRead: Date.now(),
        });
      }, localBook.id);
      const action = page.locator(".lift-toast").getByRole("button", { name: "Continue" });
      await expect(action).toBeVisible();
      expect(await position()).toEqual(before);
      if (scroll) {
        await stage.evaluate((el) => el.scrollBy(0, 3 * el.clientHeight));
        await expect.poll(() => stage.evaluate((el) => el.scrollTop)).not.toEqual(before);
      } else {
        await nextSpread(page);
        await expect(action).toBeVisible();
        await nextSpread(page);
      }
      await expect(action).toHaveCount(0, { timeout: 3000 });
    },
  );
}

test("a warm Library reopen prefers the synced passage over a conflicting percentage", async ({
  page,
  localBook,
}) => {
  const bookId = localBook.id;
  const title = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  await title.tap();
  await waitForReaderReady(page);
  for (let i = 0; i < 8; i++) await nextSpread(page);
  const destination = await currentPages(page);
  const read = () =>
    page.evaluate(async (bookId) => {
      const path = "/src/lib/db.ts";
      const { getCurrentDeviceReadingCheckpoint } = await import(path);
      return getCurrentDeviceReadingCheckpoint(bookId);
    }, bookId);
  await expect.poll(async () => (await read())?.anchor?.blockId).toBeTruthy();
  const destinationPlace = await read();
  await nextSpread(page);
  await nextSpread(page);
  const origin = await currentPages(page);
  await page.touchscreen.tap(195, 350);
  await page.getByRole("button", { name: "Back to library" }).tap();
  await expect(title).toBeVisible();
  await expect(page.locator("[data-reader-header]")).toHaveCount(0);
  await page.evaluate(async (place) => {
    const path = "/src/lib/db.ts";
    const { upsertReadingCheckpoint } = await import(path);
    await upsertReadingCheckpoint({
      deviceId: "remote-test-device",
      bookId: place.bookId,
      sourceFileId: place.sourceFileId,
      anchor: place.anchor,
      currentSpineIndex: place.currentSpineIndex,
      scrollProgress: 100,
      lastRead: Date.now(),
    });
  }, destinationPlace);
  await title.tap();
  await waitForReaderReady(page);
  await expect.poll(() => currentPages(page)).toEqual(destination);
  await page.locator(".lift-toast").getByRole("button", { name: "Undo" }).tap();
  await expect.poll(() => currentPages(page)).toEqual(origin);
});

test("choosing Continue in Scroll commits a move even before a finger scrolls", async ({
  page,
  localBook,
}) => {
  const bookId = localBook.id;
  await page.evaluate(async (bookId) => {
    localStorage.setItem("reader-reading-mode-v1", "scroll");
    const path = "/src/lib/db.ts";
    const { upsertCurrentDeviceReadingCheckpoint } = await import(path);
    await upsertCurrentDeviceReadingCheckpoint({
      bookId,
      currentSpineIndex: 2,
      scrollProgress: 20,
      lastRead: 1000,
    });
  }, bookId);
  await page.goto("/reader/" + bookId);
  await expect(page.locator('[data-reader-scroll-stage="settled"]')).toBeVisible();
  await page.evaluate(async (bookId) => {
    const path = "/src/lib/db.ts";
    const { upsertReadingCheckpoint } = await import(path);
    await upsertReadingCheckpoint({
      bookId,
      deviceId: "remote-test-device",
      currentSpineIndex: 4,
      scrollProgress: 20,
      lastRead: 2000,
    });
  }, bookId);
  await page.locator(".lift-toast").getByRole("button", { name: "Continue" }).tap();
  await expect
    .poll(() =>
      page.evaluate(async (bookId) => {
        const path = "/src/lib/db.ts";
        const { getCurrentDeviceReadingCheckpoint } = await import(path);
        const place = await getCurrentDeviceReadingCheckpoint(bookId);
        return place?.currentSpineIndex === 4 && place.movedAt > 2000;
      }, bookId),
    )
    .toBe(true);
});

test("a newer place one turn away stays quiet on arrival, reopen and the next turn", async ({
  page,
  localBook,
}) => {
  const bookId = localBook.id;
  await page.evaluate(async (bookId) => {
    const path = "/src/lib/db.ts";
    const { upsertCurrentDeviceReadingCheckpoint } = await import(path);
    await upsertCurrentDeviceReadingCheckpoint({
      bookId,
      currentSpineIndex: 4,
      scrollProgress: 10,
      lastRead: Date.now() - 20_000,
    });
  }, bookId);
  const read = () =>
    page.evaluate(async (bookId) => {
      const path = "/src/lib/db.ts";
      return (await import(path)).getCurrentDeviceReadingCheckpoint(bookId);
    }, bookId);
  await openLocalBook(page, bookId);
  await nextSpread(page);
  await expect.poll(async () => (await read())?.anchor).toBeTruthy();
  const remote = await read();
  await nextSpread(page);
  await expect.poll(async () => (await read())?.anchor).not.toEqual(remote.anchor);
  const local = await read();
  const localPages = await currentPages(page);
  await page.evaluate(async (place) => {
    const path = "/src/lib/db.ts";
    const now = Date.now();
    await (
      await import(path)
    ).upsertReadingCheckpoint({
      ...place,
      deviceId: "remote-test-device",
      lastRead: now,
      movedAt: now,
    });
  }, remote);
  const notice = page.locator(".lift-toast .handoff-device");
  await page.waitForTimeout(500);
  await expect(notice).toHaveCount(0);
  await page.reload();
  await waitForReaderReady(page);
  await expect.poll(() => currentPages(page)).toEqual(localPages);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(async () => (await read()).lastRead).toBeGreaterThan(local.lastRead);
  expect(await read()).toMatchObject({ anchor: local.anchor, movedAt: local.movedAt });
  await expect(notice).toHaveCount(0);
  await nextSpread(page);
  await expect(notice).toHaveCount(0);
});

test("Undo survives a faster source clock but still allows the next move", async ({
  page,
  localBook,
}) => {
  const bookId = localBook.id;
  const future = Date.now() + 60_000;
  await page.evaluate(async (bookId) => {
    const path = "/src/lib/db.ts";
    const { upsertCurrentDeviceReadingCheckpoint } = await import(path);
    await upsertCurrentDeviceReadingCheckpoint({
      bookId,
      currentSpineIndex: 4,
      scrollProgress: 10,
      lastRead: Date.now() - 20_000,
    });
  }, bookId);
  const remote = (chapter: number, at: number) =>
    page.evaluate(
      async ({ bookId, chapter, at }) => {
        const path = "/src/lib/db.ts";
        const { upsertReadingCheckpoint } = await import(path);
        await upsertReadingCheckpoint({
          bookId,
          deviceId: "remote-test-device",
          currentSpineIndex: chapter,
          scrollProgress: 30,
          lastRead: at,
          movedAt: at,
        });
      },
      { bookId, chapter, at },
    );
  await remote(7, future);
  await openLocalBook(page, bookId);
  const toast = page.locator(".lift-toast");
  await toast.getByRole("button", { name: "Undo" }).tap();
  await expect
    .poll(() =>
      page.evaluate(async (bookId) => {
        const path = "/src/lib/db.ts";
        const { getCurrentDeviceReadingCheckpoint } = await import(path);
        const saved = await getCurrentDeviceReadingCheckpoint(bookId);
        return saved?.currentSpineIndex === 4 && saved.movedAt <= Date.now();
      }, bookId),
    )
    .toBe(true);
  const passage = page
    .locator('[data-reader-spread-layer="current"] [data-reader-page-content]')
    .first();
  const origin = await passage.innerText();
  await page.reload();
  await waitForReaderReady(page);
  await expect(passage).toHaveText(origin, { useInnerText: true });
  await expect(toast).toHaveCount(0);
  await remote(8, future + 1);
  await expect(toast.getByRole("button", { name: "Continue" })).toBeVisible();
  await expect(passage).toHaveText(origin, { useInnerText: true });
});
