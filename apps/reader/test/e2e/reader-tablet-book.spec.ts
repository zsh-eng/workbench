import type { Page } from "@playwright/test";
import {
  currentPages,
  expect,
  nextSpread,
  openLocalBook,
  selectPassage,
  test,
  waitForReaderReady,
} from "./helpers/fixtures";

// The OPPO Pad Mini at density 2.5 as an installed app: Chrome on Android
// with touch, its 1008 × 672 screen less the status bar.
test.use({
  isMobile: true,
  hasTouch: true,
  viewport: { width: 1008, height: 640 },
  contextOptions: { screen: { width: 1008, height: 672 } },
  deviceScaleFactor: 2.5,
});

const CURRENT_SPREAD = '[data-reader-spread-layer="current"]';

/** The text on the pages, without their running heads and folios. */
const spreadText = (page: Page) =>
  page
    .locator(`${CURRENT_SPREAD} [data-reader-page-content]`)
    .evaluateAll((pages) =>
      pages
        .map((element) => element.textContent ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    );

/**
 * The reader keeps their place: the new view starts inside the old one, or
 * holds its start. In two pages the place can be on either page.
 */
async function expectPlaceKept(page: Page, before: string) {
  await waitForReaderReady(page);
  const after = await spreadText(page);
  const kept =
    before.includes(after.slice(0, 40)) || after.includes(before.slice(0, 40));
  expect(kept, `${before.slice(0, 80)} → ${after.slice(0, 80)}`).toBe(true);
}

/** Appearance → Page in the tools sidebar; the chrome shows on a tap. */
async function openLayout(page: Page) {
  const sidebar = page.locator('aside[aria-label="Reader tools"]');
  if ((await sidebar.getAttribute("aria-hidden")) !== "false") {
    const tools = page.getByRole("button", {
      name: "Open reader tools",
      exact: true,
    });
    const { width, height } = page.viewportSize()!;
    if (!(await tools.isVisible()) || (await tools.boundingBox())!.y < 0)
      await page.touchscreen.tap(width / 2, height / 2);
    await expect(tools).toBeInViewport();
    await tools.tap();
  }
  await expect(sidebar).toHaveAttribute("aria-hidden", "false");
  const row = sidebar.locator("[data-pages-row]");
  if (!(await row.isVisible()))
    await sidebar
      .getByRole("button", { name: "Reading appearance", exact: true })
      .tap();
  if (!(await row.isVisible()))
    await sidebar.getByRole("tab", { name: "Page", exact: true }).tap();
  await expect(row).toBeVisible();
  return sidebar;
}

async function choosePages(page: Page, pages: "Auto" | "One" | "Two") {
  const row = (await openLayout(page)).locator("[data-pages-row]");
  await row.getByRole("button", { name: pages, exact: true }).tap();
  await expect(row).toHaveAttribute("data-pages-row", pages.toLowerCase());
  return row;
}

test("A spread's titles and numbers share a line above the text, turn with it and yield to the bars", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  await expect.poll(() => currentPages(page)).toHaveLength(2);
  // The prompt keeps the header up on a book with no status.
  await page
    .getByRole("button", { name: "Mark as reading", exact: true })
    .tap();
  const header = page.locator("[data-reader-header][data-reader-bar-shown]");
  await expect(page.getByTestId("chrome-accessory")).toHaveCount(0);

  const { width, height } = page.viewportSize()!;
  const toggleChrome = () => page.touchscreen.tap(width / 2, height / 2);
  if (await header.count()) await toggleChrome();
  await expect(header).toHaveCount(0);

  const heads = page.locator(`${CURRENT_SPREAD} .reader-running-heads`);
  await expect(heads).toHaveCSS("opacity", "1");
  await expect(heads.locator("p").first()).toContainText(/Alice/i);
  await expect(heads.locator("p").last()).toContainText(/Chapter/i);
  // A tablet's numbers sit at the outer corners of the titles' line.
  await expect
    .poll(async () =>
      (await heads.locator("[data-reader-folio]").allTextContents()).map(
        (text) => text.trim(),
      ),
    )
    .toEqual(await currentPages(page));
  await expect(page.locator(`${CURRENT_SPREAD} .reader-folios`)).toHaveCount(0);

  // Above the text's first line, on one baseline, so nothing overlaps.
  const boxes = await page
    .locator(`${CURRENT_SPREAD} [data-reader-page-slot="0"]`)
    .evaluate((slot) => {
      const lines = [
        ...slot.querySelectorAll("p[data-reader-page-slice] > span"),
      ];
      const spread = slot.closest("[data-reader-spread-layer]")!;
      const title = spread.querySelector(".reader-running-heads p")!;
      const number = spread.querySelector(
        ".reader-running-heads [data-reader-folio]",
      )!;
      return {
        top: lines[0]!.getBoundingClientRect().top,
        title: title.getBoundingClientRect().bottom,
        number: number.getBoundingClientRect().bottom,
        numberLeft: number.getBoundingClientRect().left,
        textLeft: slot.getBoundingClientRect().left,
      };
    });
  expect(boxes.title).toBeLessThanOrEqual(boxes.top);
  expect(boxes.number).toBeLessThanOrEqual(boxes.top);
  expect(Math.abs(boxes.numberLeft - boxes.textLeft)).toBeLessThan(2);

  // The header covers this row: it hides, and the text stays put.
  const textBefore = await spreadText(page);
  await toggleChrome();
  await expect(header).toHaveCount(1);
  await expect(heads).toHaveCSS("opacity", "0");
  expect(await spreadText(page)).toBe(textBefore);

  await toggleChrome();
  await expect(header).toHaveCount(0);
  await expect(heads).toHaveCSS("opacity", "1");
});

test("A spread's baselines match across its two pages", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  let compared = 0;
  for (let turn = 0; turn < 20; turn++) {
    await nextSpread(page);
    const offsets = await page
      .locator(`${CURRENT_SPREAD} [data-reader-page-content]`)
      .evaluateAll((pages) =>
        pages.map((content) => {
          const top = content.getBoundingClientRect().top;
          const body = [
            ...content.querySelectorAll<HTMLElement>(
              "p[data-reader-page-slice]",
            ),
          ].filter(
            (block) =>
              getComputedStyle(block).fontSize ===
              getComputedStyle(content).fontSize,
          );
          return body.map((block) => ({
            top: block.getBoundingClientRect().top - top,
            line: Number(block.dataset.readerLineHeight),
          }));
        }),
      );
    for (const blocks of offsets) {
      for (const { top, line } of blocks) {
        const offGrid = Math.abs(top - Math.round(top / line) * line);
        expect(offGrid).toBeLessThan(0.5);
        compared += 1;
      }
    }
  }
  expect(compared).toBeGreaterThan(40);
});

test("A landscape tablet reads two pages and keeps its place through Pages and a turn", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  await expect.poll(() => currentPages(page)).toHaveLength(2);
  const pageWidth = await page
    .locator(`${CURRENT_SPREAD} [data-reader-page-content]`)
    .first()
    .evaluate((element) => Math.round(element.getBoundingClientRect().width));
  expect(pageWidth).toBeGreaterThanOrEqual(400);

  // Each page's first line starts below the header while it shows.
  const header = page.locator('[data-reader-header="desktop"]');
  await expect
    .poll(async () => {
      if ((await header.getAttribute("aria-hidden")) === "false") return true;
      // The middle of the spread; its sides turn pages.
      await page.touchscreen.tap(504, 320);
      return false;
    })
    .toBe(true);
  await expect(header).toHaveCSS("opacity", "1");
  const headerBox = (await header.boundingBox())!;
  const headerBottom = headerBox.y + headerBox.height;
  const firstLineTops = await page
    .locator(`${CURRENT_SPREAD} [data-reader-page-content]`)
    .evaluateAll((pages) =>
      pages.map((content) => {
        const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        let text = walker.nextNode();
        while (text && !text.textContent?.trim()) text = walker.nextNode();
        const range = document.createRange();
        range.selectNodeContents(text!);
        return range.getClientRects()[0].top;
      }),
    );
  expect(firstLineTops).toHaveLength(2);
  for (const top of firstLineTops)
    expect(top).toBeGreaterThanOrEqual(headerBottom);

  let before = await spreadText(page);
  // A browser tab cannot hide the system bars: no Full screen switch.
  await expect(
    (await openLayout(page)).getByText("Full screen while reading"),
  ).toHaveCount(0);
  await choosePages(page, "One");
  await expect.poll(() => currentPages(page)).toHaveLength(1);
  await expectPlaceKept(page, before);

  before = await spreadText(page);
  const row = await choosePages(page, "Two");
  await expect.poll(() => currentPages(page)).toHaveLength(2);
  await expectPlaceKept(page, before);

  // Two on a portrait tablet cannot fit, and the row says why.
  before = await spreadText(page);
  await page.setViewportSize({ width: 672, height: 976 });
  await expect.poll(() => currentPages(page)).toHaveLength(1);
  await expect(row).toContainText("too narrow");
  await expectPlaceKept(page, before);

  before = await spreadText(page);
  await page.setViewportSize({ width: 1008, height: 640 });
  await expect.poll(() => currentPages(page)).toHaveLength(2);
  await expectPlaceKept(page, before);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("reader-pages-v1")))
    .toBe("two");
});

test("A long-pressed passage opens a pill of big colour circles at the right edge, which holds still while its handles move it", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 3; turn++) await nextSpread(page);
  await waitForReaderReady(page);

  // Chrome on Android cancels the touch that long-presses a word, and its
  // handles move the selection with no touch the page sees.
  await page.evaluate(() => {
    const init = { bubbles: true, pointerId: 9, pointerType: "touch" };
    document.dispatchEvent(new PointerEvent("pointerdown", init));
    document.dispatchEvent(new PointerEvent("pointercancel", init));
  });
  await selectPassage(page, { index: 1, length: 12, release: false });
  const tools = page.locator("[data-selection-tools]");
  await expect(tools).toBeVisible();
  await expect(tools).toHaveAttribute("data-placement", "rail");

  // Under a right thumb: one pill in the outer margin of the right-hand
  // page, half way down, with circles a thumb can find, clear of the words.
  const yellow = tools.getByRole("button", { name: "Highlight with yellow" });
  const textEdge = await page
    .locator(`${CURRENT_SPREAD} [data-reader-page-content]`)
    .last()
    .evaluate((element) => element.getBoundingClientRect().right);
  // Where the circles rest: the same box two frames running.
  const settled = () =>
    tools.evaluate(
      (element) =>
        new Promise<number[] | null>((resolve) => {
          const box = () => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return [x, y, width, height].map(Math.round);
          };
          const first = box();
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const second = box();
              resolve(
                second.every((value, index) => value === first[index])
                  ? second
                  : null,
              );
            }),
          );
        }),
    );
  await expect.poll(settled).not.toBeNull();
  const rail = (await tools.boundingBox())!;
  expect(rail.x).toBeGreaterThanOrEqual(textEdge);
  expect(1008 - (rail.x + rail.width)).toBeLessThanOrEqual(12);
  expect(Math.abs(rail.y + rail.height / 2 - 320)).toBeLessThanOrEqual(2);
  expect((await yellow.boundingBox())!.width).toBeGreaterThanOrEqual(32);
  const before = await settled();

  // A handle drags the end a line down; the circles stay where they are.
  const grown = await page.evaluate((spread) => {
    const selection = getSelection()!;
    const range = selection.getRangeAt(0);
    const line = range.getBoundingClientRect();
    // Each line is its own run of text: end a few letters into the next.
    const walker = document.createTreeWalker(
      document.querySelector(spread)!,
      NodeFilter.SHOW_TEXT,
    );
    walker.currentNode = range.endContainer;
    const probe = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      probe.selectNodeContents(node);
      const box = probe.getBoundingClientRect();
      if (box.top < line.bottom || (node.textContent?.length ?? 0) < 4)
        continue;
      range.setEnd(node, 3);
      break;
    }
    selection.removeAllRanges();
    selection.addRange(range);
    return range.toString();
  }, CURRENT_SPREAD);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
  expect(await settled()).toEqual(before);

  // The colour takes the passage as the handles left it.
  await yellow.tap();
  await expect
    .poll(() =>
      page
        .locator(`${CURRENT_SPREAD} mark[data-highlight-id]`)
        .evaluateAll((marks) =>
          marks
            .map((mark) => mark.textContent)
            .join("")
            .replace(/\s+/g, " "),
        ),
    )
    .toBe(grown.replace(/\s+/g, " "));
  await expect(tools).toHaveCount(0);

  // A tap on the highlight brings the same circles back, its own colour
  // now the one that takes it away.
  await page.locator(`${CURRENT_SPREAD} mark[data-highlight-id]`).first().tap();
  await expect(tools).toHaveAttribute("data-placement", "rail");
  await expect(
    tools.getByRole("button", { name: "Delete highlight" }),
  ).toBeVisible();
  await expect.poll(settled).toEqual(before);
});

test.describe("Full screen while reading, installed on Android", () => {
  const isFullscreen = (page: Page) =>
    page.evaluate(() => document.fullscreenElement !== null);

  test.beforeEach(async ({ page }) => {
    // Chromium has no display-mode emulation: the page sees an installed app.
    await page.addInitScript(() => {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query: string) =>
        matchMedia(
          query.replace("(display-mode: standalone)", "(min-width: 0px)"),
        );
    });
  });

  test("Opening a book enters full screen; leaving it stays in the book; the Library shows the bars", async ({
    page,
    localBook,
  }) => {
    await page.goto("/");
    await page
      .getByRole("link", { name: /^Open / })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/reader/${localBook.id}`));
    await waitForReaderReady(page);
    await expect.poll(() => isFullscreen(page)).toBe(true);
    const url = page.url();

    // Android's back gesture leaves full screen as exitFullscreen does.
    await page.evaluate(() => document.exitFullscreen());
    await expect.poll(() => isFullscreen(page)).toBe(false);
    await nextSpread(page);
    expect(page.url()).toBe(url);
    expect(await isFullscreen(page)).toBe(false);

    // The switch takes effect in its own tap.
    const toggle = (await openLayout(page)).getByRole("switch", {
      name: "Full screen while reading",
    });
    await expect(toggle).toBeChecked();
    await toggle.tap();
    await expect(toggle).not.toBeChecked();
    await toggle.tap();
    await expect.poll(() => isFullscreen(page)).toBe(true);

    // A tap on the page shows the header with its Library button.
    const library = page.getByRole("button", { name: "Library", exact: true });
    await expect
      .poll(async () => {
        if (await library.isVisible()) return true;
        // The middle of the spread; its sides turn pages.
        await page.touchscreen.tap(504, 320);
        return false;
      })
      .toBe(true);
    await library.click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => isFullscreen(page)).toBe(false);
  });

  /** Android stops the app: the page hides, and the exit reports either side. */
  const leaveTheApp = (page: Page, exitReportsFirst: boolean) =>
    page.evaluate(async (exitFirst) => {
      const setHidden = (hidden: boolean) => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          get: () => hidden,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      };
      const exited = new Promise((resolve) =>
        document.addEventListener("fullscreenchange", resolve, { once: true }),
      );
      if (!exitFirst) setHidden(true);
      await document.exitFullscreen();
      await exited;
      if (exitFirst) setHidden(true);
      setHidden(false);
    }, exitReportsFirst);

  const openBookInFullscreen = async (page: Page, id: string) => {
    await page.goto("/");
    await page
      .getByRole("link", { name: /^Open / })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/reader/${id}`));
    await waitForReaderReady(page);
    await expect.poll(() => isFullscreen(page)).toBe(true);
  };

  for (const exitReportsFirst of [false, true]) {
    test(`Full screen comes back on the next tap after leaving the app (the exit reports ${exitReportsFirst ? "first" : "last"})`, async ({
      page,
      localBook,
    }) => {
      await openBookInFullscreen(page, localBook.id);
      await leaveTheApp(page, exitReportsFirst);
      expect(await isFullscreen(page)).toBe(false);

      // A tap on the side of the page: it goes back and still turns the page.
      const before = await currentPages(page);
      await page.touchscreen.tap(900, 320);
      await expect.poll(() => isFullscreen(page)).toBe(true);
      await expect.poll(() => currentPages(page)).not.toEqual(before);
    });
  }

  test("A swipe goes back to full screen when its page lands", async ({
    page,
    localBook,
  }) => {
    await openBookInFullscreen(page, localBook.id);
    await leaveTheApp(page, false);
    const before = await currentPages(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 800, y: 320 }],
    });
    for (const x of [760, 700, 620, 520, 420])
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: 320 }],
      });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await cdp.detach();
    await expect.poll(() => currentPages(page)).not.toEqual(before);
    await expect.poll(() => isFullscreen(page)).toBe(true);
  });

  test("Leaving on purpose keeps the bars until the header's button", async ({
    page,
    localBook,
  }) => {
    await openBookInFullscreen(page, localBook.id);
    await page.evaluate(() => document.exitFullscreen());
    await expect.poll(() => isFullscreen(page)).toBe(false);

    // The middle of the spread shows the chrome; a tap does not go back.
    const enter = page.getByRole("button", {
      name: "Enter full screen",
      exact: true,
    });
    await expect
      .poll(async () => {
        if (await enter.isVisible()) return true;
        await page.touchscreen.tap(504, 320);
        return false;
      })
      .toBe(true);
    expect(await isFullscreen(page)).toBe(false);

    await enter.tap();
    await expect.poll(() => isFullscreen(page)).toBe(true);
    await expect(enter).toHaveCount(0);
  });

  test("A refused request opens the book with the bars", async ({
    page,
    localBook,
  }) => {
    await page.addInitScript(() => {
      Element.prototype.requestFullscreen = () =>
        Promise.reject(new TypeError("Permissions check failed"));
    });
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await page.goto("/");
    await page
      .getByRole("link", { name: /^Open / })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/reader/${localBook.id}`));
    await waitForReaderReady(page);
    expect(await isFullscreen(page)).toBe(false);
    expect(errors).toEqual([]);
  });
});

/**
 * Chrome on Android shrinks only the visual viewport for the keyboard: the
 * window keeps its height, and the keyboard covers its foot.
 */
async function raiseKeyboard(page: Page, height: number) {
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    const full = window.innerHeight;
    Object.defineProperty(viewport, "height", {
      configurable: true,
      get: () => full - height,
    });
    viewport.dispatchEvent(new Event("resize"));
  }, height);
}

test("The Notebook opens to read, and Note on a passage writes above the keyboard", async ({
  page,
  localBook,
}) => {
  await page.setViewportSize({ width: 640, height: 1008 });
  await openLocalBook(page, localBook.id);
  for (let turn = 0; turn < 6; turn++) await nextSpread(page);
  await waitForReaderReady(page);
  const tools = page.getByRole("complementary", {
    name: "Reader tools",
    exact: true,
  });
  const compose = tools.getByRole("textbox", {
    name: "Write a note",
    exact: true,
  });

  // Opened from the tools, the Notebook is for reading: no keyboard.
  await page.touchscreen.tap(320, 500);
  await page
    .getByRole("button", { name: "Open reader tools", exact: true })
    .tap();
  await tools.getByRole("button", { name: "Notebook", exact: true }).tap();
  await expect(compose).toBeVisible();
  await expect(compose).not.toBeFocused();
  await tools
    .getByRole("navigation")
    .getByRole("button", { name: "Close reader tools" })
    .tap();

  // Note on a passage opens the Notebook to write.
  await page.evaluate(() => {
    const init = { bubbles: true, pointerId: 9, pointerType: "touch" };
    document.dispatchEvent(new PointerEvent("pointerdown", init));
    document.dispatchEvent(new PointerEvent("pointercancel", init));
  });
  await selectPassage(page, { index: 1, length: 12, release: false });
  await page
    .getByRole("button", { name: "Note on highlight", exact: true })
    .tap();
  await expect(compose).toBeFocused();

  // The keyboard covers the window's lower third; the field rises above it.
  const keyboard = 380;
  const top = 1008 - keyboard;
  expect((await compose.boundingBox())!.y).toBeGreaterThan(top);
  await raiseKeyboard(page, keyboard);
  await expect
    .poll(async () => {
      const box = (await compose.boundingBox())!;
      return box.y + box.height;
    })
    .toBeLessThanOrEqual(top);
  await expect(compose).toBeFocused();
  await page.keyboard.type("A thought");
  await expect(compose).toHaveValue("A thought");
});
