import { readerPath } from "../../src/lib/book-url";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  expect,
  SAMPLE_EPUB_PATH,
  test,
  waitForSheetToRest,
  openReaderTools,
  waitForReaderReady,
  turnPastCover,
} from "./helpers/fixtures";
import { removeLocalCopy, touchAndHold } from "./helpers/library-books";
import { seedHighlightBooks } from "./kit/highlight-books";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

const bookLink = (page: Page) => page.getByRole("link", { name: /^Open Alice/ }).first();
const cover = (page: Page) => bookLink(page).locator("[data-lift-preview]");
const menu = (page: Page) => page.getByRole("menu", { name: /^Actions for/ });
const toast = (page: Page) => page.locator(".lift-toast");

/** Long-presses the book and waits for its menu to come to rest. */
async function openMenu(page: Page) {
  await touchAndHold(page, cover(page));
  await expect(menu(page)).toBeVisible();
  await page.waitForTimeout(500);
  return menu(page);
}

test.describe("Library lift menu", () => {
  test("previewing a lifted cover waits for the menu to close and opens the book on request", async ({
    page,
    localBook,
  }) => {
    await (await openMenu(page)).getByRole("menuitem", { name: "Preview cover" }).tap();
    const preview = page.getByRole("dialog", { name: /^Cover of Alice/ });
    await expect(preview).toBeVisible();
    await expect(menu(page)).toBeHidden();
    await expect(page.locator("[data-tilting]")).toHaveCount(0);
    await preview.getByRole("link", { name: "Open book" }).tap();
    await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
  });

  test.describe("tablet", () => {
    test.use({
      viewport: { width: 820, height: 1180 },
      contextOptions: { screen: { width: 820, height: 1180 } },
    });

    test("the rating tray stays compact and bottom-aligned", async ({ page, localBook: _book }) => {
      const actions = await openMenu(page);
      await actions.getByRole("menuitem", { name: "Rate book…" }).tap();
      const tray = page.getByRole("dialog", { name: "Your rating" });
      await expect(tray).toBeVisible();
      await waitForSheetToRest(tray);
      const box = (await tray.boundingBox())!;
      expect(box.width).toBeLessThanOrEqual(400);
      expect(box.y + box.height).toBeGreaterThanOrEqual(1159);
      expect(box.x + box.width / 2).toBeCloseTo(410, 0);
    });
  });

  test("a horizontal rating drag previews until release and a downward swipe dismisses", async ({
    page,
    localBook,
  }) => {
    await (await openMenu(page)).getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await expect(tray).toBeVisible();
    await waitForSheetToRest(tray);
    const height = async () => (await tray.boundingBox())!.height;
    const initial = await height();
    const read = () =>
      page.evaluate(async (id) => {
        const path = "/src/lib/db.ts";
        return (await import(path)).getBookRating(id);
      }, localBook.id);
    const star = (name: string) => tray.getByRole("button", { name });
    const end = (await star("5 stars").boundingBox())!;
    const move = await touchAndHold(page, star("1 star"), {
      lift: false,
      hold: 60,
    });
    await expect(tray.getByText("Not for me")).toBeVisible();
    expect(await read()).toBeNull();
    await move({ x: end.x + end.width / 2, y: end.y + end.height / 2 });
    await expect(tray.getByText("A favourite")).toBeVisible();
    await expect(tray.locator(".rating-spark")).toHaveCount(0);
    expect(await read()).toBeNull();
    await move();
    await expect(star("5 stars").locator(".rating-spark")).toHaveCount(1);
    await expect.poll(read).toBe(5);
    await waitForSheetToRest(tray);
    expect(await height()).toBeCloseTo(initial, 0);
    // A correction at the original third star must not hit Clear rating.
    const first = (await star("1 star").boundingBox())!;
    await page.touchscreen.tap((first.x + end.x + end.width) / 2, end.y + end.height / 2);
    await expect.poll(read).toBe(3);
    await star("Clear rating").tap();
    await expect.poll(read).toBeNull();
    await expect.poll(height).toBeLessThan(initial + 2);
    await waitForSheetToRest(tray);
    const title = tray.getByRole("heading", { name: "Your rating" });
    const start = (await title.boundingBox())!;
    const pull = await touchAndHold(page, title, { lift: false, hold: 40 });
    for (const delta of [20, 60, 130, 220])
      await pull({ x: start.x + start.width / 2, y: start.y + delta });
    await pull();
    await expect(tray).toBeHidden();
    await expect(cover(page)).toBeVisible();
    expect(await read()).toBeNull();
  });

  test("rating changes sweep only crossed stars and keep the description above reset", async ({
    page,
    localBook: _book,
  }) => {
    await (await openMenu(page)).getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await waitForSheetToRest(tray);
    const stars = tray.getByRole("group", { name: "Your rating" });
    // Capture start delays during the input event, independent of frame rate.
    // React handles the press at the portal root before it bubbles to document.
    await tray.evaluate((element) => {
      document.addEventListener("pointerdown", () => {
        const delays = Array.from(
          element.querySelectorAll(".rating-fill"),
          (face) =>
            face
              .getAnimations()
              .find((anim) => anim.id === "rating-wave")
              ?.effect?.getTiming().delay ?? null,
        );
        element.setAttribute("data-test-wave", JSON.stringify(delays));
      });
    });
    const wave = async () =>
      JSON.parse((await tray.getAttribute("data-test-wave"))!) as (number | null)[];
    const at = async (score: number) => stars.getByRole("button", { name: score + " stars" }).tap();
    await at(5);
    const up = await wave();
    expect(up[0]).toBe(0);
    for (let i = 1; i < 5; i++) expect(up[i]).toBeGreaterThan(up[i - 1]!);
    const label = (await tray.getByText("A favourite").boundingBox())!;
    const clear = tray.getByRole("button", { name: "Clear rating" });
    const row = (await stars.boundingBox())!;
    expect(label.x + label.width / 2).toBeCloseTo(row.x + row.width / 2, 0);
    expect((await clear.boundingBox())!.y).toBeGreaterThanOrEqual(label.y + label.height - 1);
    await at(2);
    const down = await wave();
    expect(down.slice(0, 2)).toEqual([null, null]);
    expect(down[4]).toBe(0);
    expect(down[3]).toBeGreaterThan(0);
    expect(down[2]).toBeGreaterThan(down[3]!);
    await clear.tap();
    await expect(tray.getByText("How was it?")).toBeVisible();
    expect((await stars.boundingBox())!.y).toBeCloseTo(row.y, 0);
  });

  test("the selected star dips, stays down while held and lifts on release", async ({
    page,
    localBook: _book,
  }) => {
    await (await openMenu(page)).getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await waitForSheetToRest(tray);
    const button = tray.getByRole("button", { name: "3 stars" });
    const face = button.locator(".rating-star");
    const width = async () => (await face.boundingBox())!.width;
    const rest = await width();
    const target = (await button.boundingBox())!;
    const release = await touchAndHold(page, button, { lift: false, hold: 400 });
    expect(await width()).toBeLessThan(rest * 0.95);
    expect(await button.boundingBox()).toEqual(target);
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(tray.locator(".rating-spark")).toHaveCount(0);
    // Crossing the drag threshold inside the same star must not restart
    // the press. Record the release frame before the animation can finish.
    await face.evaluate((star) => {
      document.addEventListener(
        "pointerup",
        () => {
          const lift = star.getAnimations().find((a) => a.id === "rating-lift");
          star.setAttribute("data-test-delay", String(lift?.effect?.getTiming().delay));
        },
        { once: true },
      );
    });
    await release({ x: target.x + target.width / 2 + 8, y: target.y + target.height / 2 });
    await release();
    await expect(face).toHaveAttribute("data-test-delay", "-80");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(button.locator(".rating-spark")).toHaveCount(1);

    // Seek an instantaneous activation on the same star. A quick tap must
    // show the dip even when down and up land in the same frame.
    const sizes = await button.evaluate((element) => {
      const star = element.querySelector(".rating-star")!;
      (element as HTMLButtonElement).click();
      const lift = star.getAnimations().find((a) => a.id === "rating-lift")!;
      lift.pause();
      return [0, 80, 170, 330].map((time) => {
        lift.currentTime = time;
        return star.getBoundingClientRect().width;
      });
    });
    expect(sizes[1]!).toBeLessThan(sizes[0]! * 0.95);
    expect(sizes[2]!).toBeGreaterThan(sizes[3]! * 1.04);
  });

  test("each rating sparks once on the selected star, including a repeat", async ({
    page,
    localBook: _book,
  }) => {
    await (await openMenu(page)).getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await waitForSheetToRest(tray);
    const sparks = tray.locator(".rating-spark");
    await expect(sparks).toHaveCount(0);
    let previousRating = 0;
    for (const n of [5, 1, 4, 2, 3]) {
      const star = tray.getByRole("button", { name: n === 1 ? "1 star" : n + " stars" });
      // Keyboard activation starts the wave and sparks in the same event,
      // without any variable time spent holding a finger down.
      if (n === 5) await star.press("Enter");
      else await star.tap();
      await expect(sparks).toHaveCount(1);
      await expect(star.locator(".rating-spark")).toHaveCount(1);
      // Seek the actual pseudo-elements. A centred container alone can hide
      // a late or undersized fleck that pulls the burst to one side.
      const burst = await sparks.evaluate((el) => {
        const animations = el.getAnimations({ subtree: true });
        const timings = animations.map((animation) => animation.effect!.getTiming());
        const delay = timings[0]!.delay!;
        const sample = (ms: number) => {
          for (const animation of animations) {
            animation.pause();
            animation.currentTime = ms;
          }
          const star = el.closest(".rating-star")!.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return ["::before", "::after"].map((pseudo) => {
            const style = getComputedStyle(el, pseudo);
            const matrix = new DOMMatrix(style.transform);
            return {
              x: box.x + box.width / 2 - (star.x + star.width / 2) + matrix.m41,
              width: parseFloat(style.width) * Math.hypot(matrix.a, matrix.b),
            };
          });
        };
        return {
          timings,
          rising: sample(delay + 100),
          peak: sample(delay + 350),
        };
      });
      expect(burst.timings).toHaveLength(2);
      for (const timing of burst.timings) {
        expect(timing.duration).toBeGreaterThan(800);
        if (n === 5) expect(timing.delay).toBeGreaterThan(50);
        expect(timing.delay).toBeLessThanOrEqual(n > previousRating ? 75 : 40);
      }
      previousRating = n;
      for (const [a, b] of [burst.rising, burst.peak]) {
        expect(a!.x).toBeCloseTo(-b!.x, 0);
        expect(Math.abs(a!.x)).toBeGreaterThan(4);
        expect(a!.width).toBeCloseTo(b!.width, 0);
      }
      expect(burst.rising[0]!.width).toBeGreaterThan(4);
      expect(burst.rising[0]!.width).toBeLessThan(burst.peak[0]!.width);
      expect(burst.peak[0]!.width).toBeGreaterThanOrEqual(11);
    }
    const previous = await sparks.elementHandle();
    await tray.getByRole("button", { name: "3 stars" }).press("Enter");
    await expect(sparks).toHaveCount(1);
    expect(await previous!.evaluate((el) => el.isConnected)).toBe(false);
    await tray.getByRole("button", { name: "Clear rating" }).tap();
    await expect(sparks).toHaveCount(0);
  });

  test("the quick menu reflects a Library rating when the book opens", async ({
    page,
    localBook: _book,
  }) => {
    await (await openMenu(page)).getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await tray.getByRole("button", { name: "3 stars" }).tap();
    await expect(tray.getByText("I liked it")).toBeVisible();
    await tray.getByRole("button", { name: "Close" }).tap();
    await expect(tray).toBeHidden();
    await expect(page.getByRole("img", { name: "Rated 3 out of 5" }).first()).toBeVisible();
    await bookLink(page).tap();
    await waitForReaderReady(page);
    await turnPastCover(page);
    await page.touchscreen.tap(195, 350);
    const tools = await openReaderTools(page);
    await tools.getByRole("button", { name: /Reading status/ }).tap();
    await page.getByRole("menuitem", { name: "Edit rating…" }).tap();
    await expect(tray.getByRole("button", { name: "3 stars" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("a cancelled rating restores the score and leaves keyboard controls usable", async ({
    page,
    localBook: _book,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await (await openMenu(page)).getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await waitForSheetToRest(tray);
    const four = tray.getByRole("button", { name: "4 stars" });
    await four.tap();
    await expect(four).toHaveAttribute("aria-pressed", "true");
    const two = tray.getByRole("button", { name: "2 stars" });
    const box = (await two.boundingBox())!;
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await expect(tray.getByText("It was okay")).toBeVisible();
    await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await client.detach();
    await expect(tray.getByText("I loved it")).toBeVisible();
    await expect(four).toHaveAttribute("aria-pressed", "true");
    await two.press("Space");
    await expect(two).toHaveAttribute("aria-pressed", "true");
    expect(await two.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  });

  test("a status tap over a second row of covers stays in the Library", async ({ page }) => {
    await page.goto("/");
    await seedHighlightBooks(page);
    await page.reload();
    const target = page.getByRole("link", { name: "Open Walden" }).locator("[data-lift-preview]");
    await expect(target).toBeVisible();
    await touchAndHold(page, target);
    const finished = menu(page).getByRole("menuitemradio", {
      name: "Finished",
    });
    await expect(finished).toBeVisible();
    await page.waitForTimeout(500);
    await finished.tap();
    await expect(menu(page)).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
    await expect(target).toBeVisible();
    // A still-live finish toast for Walden must not cover another book's tray.
    await expect(toast(page).getByRole("button", { name: "4 stars" })).toBeVisible();
    const other = page.getByRole("link", { name: "Open Pride and Prejudice" });
    await touchAndHold(page, other.locator("[data-lift-preview]"));
    await expect(menu(page)).toBeVisible();
    await page.waitForTimeout(500);
    await menu(page).getByRole("menuitem", { name: "Rate book…" }).tap();
    await expect(toast(page)).toBeHidden();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await expect(tray.getByText("Pride and Prejudice")).toBeVisible();
    await tray.getByRole("button", { name: "4 stars" }).tap();
    await tray.getByRole("button", { name: "Close" }).tap();
    await expect(other.getByRole("img", { name: "Rated 4 out of 5" })).toBeVisible();
  });

  test("Goodreads keeps its exact score until Reader overrides it, without changing status", async ({
    page,
    localBook,
  }) => {
    await page.getByRole("link", { name: "Journal", exact: true }).click();
    await page.getByLabel("Sources", { exact: true }).selectOption("manage");
    const work = {
      id: "example",
      readerId: localBook.id,
      title: "Alice",
      author: "Lewis Carroll",
      libby: [],
      cover: null,
      goodreads: { shelf: "read", rating: 4.25, review: "", dateRead: null },
    };
    await page.getByLabel("Import history").setInputFiles({
      name: "History.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, books: [work] })),
    });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    const imported = page.getByRole("img", { name: "Your Goodreads rating: 4.25 out of 5" });
    await expect(imported).toBeVisible();
    await page.reload();
    await expect(imported).toBeVisible();
    // Load Vite's dev modules before cutting the network.
    const read = () =>
      page.evaluate(async (id) => {
        const path = "/src/lib/db.ts";
        const { getBook, getReadingStatus } = await import(path);
        return [(await getBook(id)).rating ?? null, await getReadingStatus(id)];
      }, localBook.id);
    expect(await read()).toEqual([null, null]);
    await page.context().setOffline(true);
    await (await openMenu(page)).getByRole("menuitem", { name: "Rate book…" }).tap();
    const tray = page.getByRole("dialog", { name: "Your rating" });
    await expect(tray.getByText("You rated it 4.25 on Goodreads")).toBeVisible();
    await expect(tray.locator(".rating-fill").last()).toHaveCSS(
      "clip-path",
      "inset(0px 75% 0px 0px)",
    );
    await tray.getByRole("button", { name: "3 stars" }).tap();
    await expect(tray.getByText("I liked it")).toBeVisible();
    await expect.poll(read).toEqual([3, null]);
    await tray.getByRole("button", { name: "Use Goodreads rating (4.25)" }).tap();
    await expect(tray.getByText("You rated it 4.25 on Goodreads")).toBeVisible();
    await expect(tray.locator(".rating-fill").last()).toHaveCSS(
      "clip-path",
      "inset(0px 75% 0px 0px)",
    );
    await tray.getByRole("button", { name: "Close" }).tap();
    await expect(imported).toBeVisible();
    await expect.poll(read).toEqual([null, null]);
    await page.context().setOffline(false);
    await page.evaluate(async () => {
      const path = "/src/data/journal.ts";
      await (await import(path)).removeHistory();
    });
    await expect(imported).toHaveCount(0);
  });

  test("rating a finished book works offline and survives a reload, edit and clear", async ({
    page,
    localBook,
    context,
  }) => {
    const read = () =>
      page.evaluate(async (id) => {
        const path = "/src/lib/db.ts";
        const { getBook, getReadingStatus } = await import(path);
        return {
          status: await getReadingStatus(id),
          rating: (await getBook(id))?.rating ?? null,
        };
      }, localBook.id);
    await read();
    await context.setOffline(true);
    await (await openMenu(page)).getByRole("menuitemradio", { name: "Finished" }).tap();
    const four = toast(page).getByRole("button", { name: "4 stars" });
    await four.tap();
    await expect(four.locator(".rating-spark")).toHaveCount(1);
    await expect.poll(read).toEqual({ status: "finished", rating: 4 });
    await context.setOffline(false);
    await page.reload();
    await page.getByRole("button", { name: "Finished", exact: true }).tap();
    await expect(page.getByRole("img", { name: "Rated 4 out of 5" }).first()).toBeVisible();
    await (await openMenu(page)).getByRole("menuitem", { name: "Edit rating…" }).tap();
    const dialog = page.getByRole("dialog", { name: "Your rating" });
    await expect(dialog.getByRole("button", { name: "4 stars" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await dialog.getByRole("button", { name: "5 stars" }).tap();
    await expect.poll(read).toEqual({ status: "finished", rating: 5 });
    await dialog.getByRole("button", { name: "Clear rating" }).tap();
    await expect.poll(read).toEqual({ status: "finished", rating: null });
    await dialog.getByRole("button", { name: "Close" }).tap();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("img", { name: /Rated/ })).toHaveCount(0);
  });

  test("a long press lifts the book over the page, and a tap beside it puts it back", async ({
    page,
    localBook: _book,
  }) => {
    const opened = await openMenu(page);
    // The book is on this device, so the menu offers no download.
    await expect(opened.getByRole("menuitem")).toHaveText([
      "Open",
      "Preview cover",
      "Rate book…",
      "Archive",
      "Remove book…",
    ]);
    await expect(opened.getByRole("menuitemradio")).toHaveText([
      "Want to read",
      "Reading",
      "Finished",
      "Did not finish",
    ]);
    await expect(opened.getByRole("menuitemradio", { name: "Want to read" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // The copy is where the cover was; the cover waits under it.
    await expect(cover(page)).toBeHidden();
    const lifted = await page.locator(".lift-menu-preview").boundingBox();
    const panel = (await opened.boundingBox())!;
    expect(panel.y - (lifted!.y + lifted!.height)).toBeCloseTo(7, 0);
    expect(panel.y + panel.height).toBeLessThanOrEqual(844 - 10);

    await page.touchscreen.tap(300, 60);
    await expect(opened).toBeHidden();
    await expect(cover(page)).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test("a tap still opens the book, and a finger that moves opens nothing", async ({
    page,
    localBook,
  }) => {
    // A finger that moves is scrolling.
    const box = (await cover(page).boundingBox())!;
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x: box.x + box.width / 2, y, id: 1 }],
      });
    await touch("touchStart", box.y + 120);
    await touch("touchMove", box.y + 90);
    await page.waitForTimeout(500);
    await expect(menu(page)).toBeHidden();
    await touch("touchEnd");
    await client.detach();

    await bookLink(page).tap();
    await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
  });

  test("an action answers with a toast as the menu starts to close", async ({
    page,
    localBook: _book,
  }) => {
    const opened = await openMenu(page);
    // Whether the menu is still there when the toast arrives.
    await page.evaluate(() => {
      (window as unknown as { liftHandover: Promise<boolean> }).liftHandover = new Promise(
        (resolve) => {
          new MutationObserver((_, observer) => {
            if (!document.querySelector(".lift-toast")) return;
            observer.disconnect();
            resolve(document.querySelector("[data-lift-menu]") !== null);
          }).observe(document.body, { childList: true, subtree: true });
        },
      );
    });
    await opened.getByRole("menuitemradio", { name: "Finished" }).tap();

    await expect(toast(page)).toHaveText("Finished");
    expect(
      await page.evaluate(
        () => (window as unknown as { liftHandover: Promise<boolean> }).liftHandover,
      ),
    ).toBe(true);
    await expect(opened).toBeHidden();
    await expect(cover(page)).toBeVisible();
    // The toast leaves by itself.
    await expect(toast(page)).toBeHidden({ timeout: 9000 });
  });

  test("a book that is only on the server offers its download", async ({ page, localBook }) => {
    const sourceFileId = await removeLocalCopy(page, localBook.id);
    const bytes = await readFile(SAMPLE_EPUB_PATH);
    let requests = 0;
    await page.route(`**/api/files/${sourceFileId}`, async (route) => {
      requests += 1;
      await route.fulfill({ body: bytes, contentType: "application/epub+zip" });
    });
    await page.goto("/");

    const opened = await openMenu(page);
    await expect(opened.getByRole("menuitem")).toHaveText([
      "Open",
      "Preview cover",
      "Download for offline",
      "Rate book…",
      "Archive",
      "Remove book…",
    ]);
    await opened.getByRole("menuitem", { name: "Download for offline" }).tap();
    await expect(opened).toBeHidden();
    await expect.poll(() => requests).toBe(1);

    // Once the book is here, the row goes.
    await expect(async () => {
      await page.keyboard.press("Escape");
      await expect(menu(page)).toBeHidden();
      await expect((await openMenu(page)).getByRole("menuitem")).toHaveText([
        "Open",
        "Preview cover",
        "Rate book…",
        "Archive",
        "Remove book…",
      ]);
    }).toPass({ timeout: 20_000 });
  });

  test("a status from the menu moves the book to the Reading shelf", async ({
    page,
    localBook: _book,
  }) => {
    const opened = await openMenu(page);
    await opened.getByRole("menuitemradio", { name: "Reading" }).tap();
    await expect(toast(page)).toHaveText("Changed Want to read to Reading.");
    await expect(opened).toBeHidden();

    const shelf = page.getByRole("region", { name: "Reading" });
    await expect(shelf.getByRole("link", { name: /^Open Alice/ })).toBeVisible();

    // The shelf's book has the same menu, with its new first row.
    await touchAndHold(page, shelf.locator("[data-lift-preview]"));
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByRole("menuitem").first()).toHaveText("Continue reading");
    await expect(menu(page).getByRole("menuitemradio", { name: "Reading" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
  });

  test("the finger that opened the menu slides to a row and lifts there", async ({
    page,
    localBook: _book,
  }) => {
    // Resolve the image under the pressing finger. Removing the original
    // touch target would lose the drag and the eventual touchend.
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = ".cover-arrives { animation-duration: 30s !important }";
        document.head.append(style);
      });
    });
    await page.reload();
    const placeholder = cover(page).locator("canvas[data-blur-hash]");
    await expect(placeholder).toBeVisible();
    const image = cover(page).locator("img.cover-arrives");
    await expect(image).toBeVisible();
    const finger = await touchAndHold(page, cover(page), { lift: false });
    await expect(menu(page)).toBeVisible();
    await image.evaluate((element) =>
      element.getAnimations().forEach((animation) => animation.finish()),
    );
    await expect(placeholder).toHaveCount(0);
    await page.waitForTimeout(500);
    const start = (await cover(page).boundingBox())!;
    const row = (await menu(page).getByRole("menuitemradio", { name: "Finished" }).boundingBox())!;
    const to = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
    await finger({ x: start.x + start.width / 2, y: (start.y + to.y) / 2 });
    await finger(to);
    const highlight = page.locator(".lift-menu-highlight");
    await expect(highlight).toHaveAttribute("data-on", "");
    const lit = (await highlight.boundingBox())!;
    expect(lit.y).toBeCloseTo(row.y, 0);

    await finger();
    await expect(toast(page)).toHaveText("Finished");
    await expect(menu(page)).toBeHidden();
  });

  test("a finger that lifts where it pressed chooses nothing", async ({
    page,
    localBook: _book,
  }) => {
    // The press ends over the open menu or the lifted book; either way the
    // menu stays, with no row chosen.
    const opened = await openMenu(page);
    await page.waitForTimeout(400);
    await expect(opened).toBeVisible();
    await expect(toast(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test("Remove book… asks once the menu has gone", async ({ page, localBook: _book }) => {
    const opened = await openMenu(page);
    await opened.getByRole("menuitem", { name: "Remove book…" }).tap();
    const dialog = page.getByRole("dialog", { name: "Remove book?" });
    await expect(dialog).toBeVisible();
    await expect(opened).toBeHidden();
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(dialog).toBeHidden();
    await expect(cover(page)).toBeVisible();
  });

  test("Open leaves for the reader", async ({ page, localBook }) => {
    const opened = await openMenu(page);
    await opened.getByRole("menuitem", { name: "Open" }).tap();
    await expect(page).toHaveURL(readerPath(localBook.id, "Alice's Adventures in Wonderland"));
    await expect(page.locator("[data-lift-menu]")).toHaveCount(0);
  });

  test("a second toast takes the first one's place", async ({ page, localBook: _book }) => {
    let opened = await openMenu(page);
    await opened.getByRole("menuitemradio", { name: "Finished" }).tap();
    await expect(toast(page)).toHaveText("Finished");
    await expect(opened).toBeHidden();

    opened = await openMenu(page);
    await opened.getByRole("menuitemradio", { name: "Did not finish" }).tap();
    await expect(
      toast(page).filter({ hasText: "Changed Finished to Did not finish." }),
    ).toBeVisible();
    await expect(toast(page)).toHaveCount(1);
  });
});

test("Archive from the lift menu, then restore", async ({ page, localBook: _book }) => {
  await (await openMenu(page)).getByRole("menuitem", { name: "Archive", exact: true }).tap();
  await expect(bookLink(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Archive", exact: true }).tap();
  await expect(bookLink(page)).toBeVisible();
  await (await openMenu(page)).getByRole("menuitem", { name: "Move to Library" }).tap();
  await expect(bookLink(page)).toHaveCount(0);
  await page.getByRole("button", { name: "All", exact: true }).tap();
  await expect(bookLink(page)).toBeVisible();
});
