import { expect, currentPages, waitForReaderReady } from "./helpers/fixtures";
import { test } from "./helpers/profile-test";
import { importAndOpenEpub } from "./helpers/reader-books";
import { galleryBook, title } from "./kit/chapter-gallery";
import { drag } from "./kit/reader-gallery";
import { turnToCover } from "./kit/turn-to-image";
import { diagramBook } from "./kit/diagram-book";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test("a page tap cannot also open the incoming image, but a second tap can", async ({
  page,
  localBook,
}) => {
  await page.goto(`/reader/${localBook.id}`);
  await waitForReaderReady(page);
  const viewer = page.getByRole("dialog", { name: "Chapter image" });
  const { x, y } = await turnToCover(page);
  await expect(viewer).toHaveCount(0);
  await page.touchscreen.tap(x, y);
  await expect(viewer).toBeVisible();
});

test("a zoomed diagram stays open across rotation without turning the page", async ({
  page,
  browserName,
}) => {
  await page.addInitScript(() => localStorage.setItem("reader-debug-enabled-v1", "false"));
  await importAndOpenEpub(page, await diagramBook(page), "A replicated write");
  const pages = await currentPages(page);
  const diagram = page
    .locator('[data-reader-spread-layer="current"] [data-reader-image-ready]')
    .first();
  const viewer = page.getByRole("dialog", { name: "Chapter image" });
  await diagram.tap();
  await expect(viewer).toBeVisible();
  const image = viewer.locator("img");
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(1536);
  if (browserName === "webkit") {
    // WebKit has no two-finger Playwright input. Exercise the same zoom
    // controls and layout through the rotation on its phone profile.
    await viewer.getByRole("button", { name: "Zoom in", exact: true }).tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(viewer).toContainText("150%");
    await page.setViewportSize({ width: 390, height: 844 });
    await viewer.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(viewer).toHaveCount(0);
    await waitForReaderReady(page);
    await expect.poll(() => currentPages(page)).toEqual(pages);
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  let y = 410;
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...xs: number[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: xs.map((x, id) => ({ x, y, id })),
    });
  await touch("touchStart", 150, 240);
  await touch("touchMove", 105, 285);
  await touch("touchMove", 60, 330);
  await touch("touchEnd");
  await expect(viewer).toContainText("300%");
  await expect.poll(async () => (await image.boundingBox())!.width).toBeGreaterThan(1000);
  const before = (await image.boundingBox())!.x;
  // Give the native scroller frame-spaced samples for its release velocity.
  await drag(page, -120, 0, 6);
  await expect.poll(async () => (await image.boundingBox())!.x).toBeLessThan(before - 80);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(viewer).toContainText("300%");
  // The right-hand side of the diagram should stay in view as the viewport widens.
  await expect.poll(async () => (await image.boundingBox())!.x).toBeLessThan(-160);
  await page.keyboard.press("ArrowRight");
  await page.setViewportSize({ width: 390, height: 844 });
  await viewer.getByRole("button", { name: "Reset zoom" }).tap();
  await expect(viewer).toContainText("100%");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await waitForReaderReady(page);
  await expect.poll(() => currentPages(page)).toEqual(pages);
  await diagram.tap();
  await expect(viewer).toContainText("100%");
  await page.touchscreen.tap(195, 410);
  await page.touchscreen.tap(195, 410);
  await expect(viewer).toContainText("250%");
  await viewer.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(viewer).toHaveCount(0);
  await diagram.tap();
  await expect(viewer).toContainText("100%");
  await touch("touchStart", 195);
  for (y of [435, 465, 505, 545, 610]) await touch("touchMove", 195);
  await touch("touchEnd");
  await expect(viewer).toHaveCount(0);
  await expect.poll(() => currentPages(page)).toEqual(pages);

  // A horizontal swipe starting on the image in the book still turns a page.
  const box = (await diagram.boundingBox())!;
  y = box.y + box.height / 2;
  await touch("touchStart", 310);
  for (const x of [275, 215, 165, 110, 65]) await touch("touchMove", x);
  await touch("touchEnd");
  await expect.poll(() => currentPages(page)).not.toEqual(pages);
  await expect(viewer).toHaveCount(0);
});

test("a flick keeps scrolling the zoomed slide after release, then pinch can zoom back out", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Multi-touch and flick input require CDP.");
  await importAndOpenEpub(page, await galleryBook(page), title);
  await page.locator('[data-reader-spread-layer="current"] img[data-lightbox]').first().tap();
  const viewer = page.locator("dialog.wb-lightbox");
  const slide = viewer.locator("[data-current]");
  const image = slide.locator("img");
  await viewer.getByRole("button", { name: "Zoom in", exact: true }).tap();
  await viewer.getByRole("button", { name: "Zoom in", exact: true }).tap();
  await expect(viewer).toContainText("225%");
  await image.evaluate((img) => Promise.all(img.getAnimations().map((a) => a.finished)));
  const before = await slide.evaluate((el) => el.scrollLeft);
  const left = (await image.boundingBox())!.x;
  // Fix the release velocity independently of the test runner's load.
  const cdp = await page.context().newCDPSession(page);
  const start = Date.now() / 1000 - 0.06;
  for (let i = 0; i <= 6; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: i === 0 ? "touchStart" : "touchMove",
      touchPoints: [{ x: 240 - 15 * i, y: 410 }],
      timestamp: start + i * 0.01,
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
    timestamp: start + 0.065,
  });
  // The finger moved only 90px. Native momentum should carry the slide farther.
  await expect.poll(() => slide.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before + 110);
  await expect.poll(async () => (await image.boundingBox())!.x).toBeLessThan(left - 110);
  await expect(viewer).toHaveAccessibleName("Image 1 of 3");
  for (const span of [240, 180, 120, 80, 0]) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: span === 240 ? "touchStart" : span ? "touchMove" : "touchEnd",
      touchPoints: span ? [195 - span / 2, 195 + span / 2].map((x, id) => ({ x, y: 410, id })) : [],
    });
  }
  await cdp.detach();
  await expect(viewer).toContainText("100%");
  await drag(page, -230, 0);
  await expect(viewer).toHaveAccessibleName("Image 2 of 3");
});

test("Scroll opens a book image and keeps the reading position when it closes", async ({
  page,
  localBook,
}) => {
  await page.addInitScript(() => localStorage.setItem("reader-reading-mode-v1", "scroll"));
  await page.goto(`/reader/${localBook.id}`);
  const column = page.locator('[data-reader-scroll-stage="settled"]');
  const diagram = column.locator("[data-reader-image-ready]").first();
  await expect(diagram).toBeVisible();
  const top = await column.evaluate((node) => node.scrollTop);
  await diagram.tap();
  const viewer = page.locator("dialog[open]");
  await viewer.getByRole("button", { name: "Zoom in", exact: true }).tap();
  await expect(viewer).toContainText("150%");
  await viewer.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(viewer).toHaveCount(0);
  await expect(diagram).toBeVisible();
  expect(await column.evaluate((node) => node.scrollTop)).toBe(top);
});

for (const mode of ["pages", "scroll"]) {
  test(`The chapter gallery visits unmounted figures and returns to the same place in ${mode}`, async ({
    page,
  }) => {
    await importAndOpenEpub(page, await galleryBook(page), title);
    if (mode === "scroll") {
      await page.evaluate(() => localStorage.setItem("reader-reading-mode-v1", "scroll"));
      await page.reload();
    }
    const container = page.locator(
      mode === "scroll"
        ? '[data-reader-scroll-stage="settled"]'
        : '[data-reader-spread-layer="current"]',
    );
    const source = container.locator("img[data-lightbox]").first();
    await expect(source).toBeVisible();
    if (mode === "scroll")
      await container.evaluate((el) => {
        el.scrollTop = 52;
      });
    const top = await container.evaluate((el) => el.scrollTop);
    const before = await currentPages(page);
    await source.tap();
    const viewer = page.locator("dialog.wb-lightbox");
    const current = viewer.locator("[data-current] img");
    const next = viewer.getByRole("button", { name: "Next image" });
    const prev = viewer.getByRole("button", { name: "Previous image" });
    await expect(viewer).toHaveAccessibleName("Image 1 of 3");
    await expect(prev).toBeDisabled();
    await expect(viewer.locator("img")).toHaveCount(2);
    await drag(page, 165, 2);
    await expect(viewer).toHaveAccessibleName("Image 1 of 3");
    await drag(page, -230, 9);
    await expect(viewer).toHaveAccessibleName("Image 2 of 3");
    await expect(current).toHaveAttribute("alt", "Venus");
    await expect(viewer.locator("img")).toHaveCount(3);
    await page.keyboard.press("ArrowRight");
    await expect(next).toBeDisabled();
    await expect(current).toHaveAttribute("alt", "Earth");
    await expect
      .poll(() => current.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(1200);
    await expect(viewer.locator("img")).toHaveCount(2);
    await prev.tap();
    await expect(viewer).toHaveAccessibleName("Image 2 of 3");
    await viewer.getByRole("button", { name: "Zoom in", exact: true }).tap();
    await page.keyboard.press("ArrowRight");
    await expect(viewer).toHaveAccessibleName("Image 2 of 3");
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(source).toHaveCSS("opacity", "1");
    expect(await container.evaluate((el) => el.scrollTop)).toBe(top);
    if (mode === "pages") expect(await currentPages(page)).toEqual(before);
  });
}

test("a cancelled pull returns to fit, and a committed one morphs to the inline figure", async ({
  page,
}) => {
  await importAndOpenEpub(page, await galleryBook(page), title);
  const source = page.locator('[data-reader-spread-layer="current"] img[data-lightbox]').first();
  const origin = (await source.boundingBox())!;
  await source.tap();
  const viewer = page.locator("dialog.wb-lightbox");
  const image = viewer.locator("[data-current] img");
  const rested = () =>
    image.evaluate((img) =>
      Promise.all(img.getAnimations().map((a) => a.finished)).then(() => true),
    );
  await expect(viewer).toBeVisible();
  await rested();
  const fit = (await image.boundingBox())!;
  await drag(page, 2, 40, 14);
  await rested();
  expect((await image.boundingBox())!.y).toBeCloseTo(fit.y, 0);
  await expect(viewer.locator(".wb-lightbox-shade")).toHaveCSS("opacity", "1");
  const frames = await image.evaluateHandle((img) => {
    const result: { y: number; width: number; opacity: number }[] = [];
    const shade = document.querySelector(".wb-lightbox-shade")!;
    const record = () => {
      if (!img.isConnected) return;
      const box = img.getBoundingClientRect();
      result.push({
        y: box.y,
        width: box.width,
        opacity: Number(getComputedStyle(shade).opacity),
      });
      requestAnimationFrame(record);
    };
    record();
    return result;
  });
  await drag(page, 20, 185);
  await expect(viewer).toHaveCount(0);
  const captured = await frames.jsonValue();
  const peak = Math.max(...captured.map((frame) => frame.y));
  expect(peak).toBeGreaterThan(fit.y + 100);
  const exit = captured.slice(captured.findIndex((frame) => frame.y === peak));
  expect(exit[0]!.opacity).toBeLessThan(0.7);
  expect(exit.some((frame) => frame.y < fit.y - 10 && frame.y > origin.y + 10)).toBe(true);
  expect(Math.abs(exit.at(-1)!.y - origin.y)).toBeLessThan(5);
  expect(Math.abs(exit.at(-1)!.width - origin.width)).toBeLessThan(5);
  await expect(source).toHaveCSS("opacity", "1");
});

test("grabbing a returning image keeps its position under the finger", async ({ page }) => {
  await importAndOpenEpub(page, await galleryBook(page), title);
  await page.locator('[data-reader-spread-layer="current"] img[data-lightbox]').first().tap();
  const img = page.locator("dialog.wb-lightbox [data-current] img");
  await img.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true),
  );
  const fit = (await img.boundingBox())!;
  await page.mouse.move(195, 410);
  await page.mouse.down();
  await page.mouse.move(195, 480, { steps: 6 });
  // Hold the actual return spring at a reproducible point while the next
  // pointer is dispatched. A pointerdown must leave the image there.
  await page.waitForTimeout(110);
  await page.mouse.up();
  await img.evaluate((el) => {
    const spring = el.getAnimations()[0]!;
    spring.pause();
    spring.currentTime = 40;
  });
  const held = (await img.boundingBox())!;
  expect(held.y).toBeGreaterThan(fit.y + 20);
  await page.mouse.down();
  expect((await img.boundingBox())!.y).toBeCloseTo(held.y, 0);
  await page.mouse.move(195, 492);
  expect((await img.boundingBox())!.y).toBeGreaterThan(held.y);
  await page.mouse.move(195, 645, { steps: 5 });
  await page.mouse.up();
  await expect(img).toHaveCount(0);
});

test.describe("desktop trackpad", () => {
  // Mobile WebKit does not accept wheel events from Playwright.
  test.use({
    isMobile: false,
    hasTouch: false,
    viewport: { width: 1024, height: 768 },
  });
  test("a zoomed image scrolls with the trackpad and can be dragged back", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await importAndOpenEpub(page, await galleryBook(page), title);
    await page.locator('[data-reader-spread-layer="current"] img[data-lightbox]').first().click();
    const viewer = page.locator("dialog.wb-lightbox");
    const image = viewer.locator("[data-current] img");
    await image.click();
    await expect(viewer).toContainText("250%");
    const before = (await image.boundingBox())!;
    await page.mouse.wheel(90, 110);
    await expect.poll(async () => (await image.boundingBox())!.x).toBeLessThan(before.x - 60);
    await expect.poll(async () => (await image.boundingBox())!.y).toBeLessThan(before.y - 80);
    await expect(viewer).toContainText("250%");
    const scrolled = (await image.boundingBox())!;
    await page.mouse.move(500, 350);
    await page.mouse.down();
    await page.mouse.move(590, 460, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await image.boundingBox())!.y).toBeGreaterThan(scrolled.y + 80);
    await expect(viewer).toHaveAccessibleName("Image 1 of 3");
  });

  test("a trackpad gesture advances once, with reduced motion and no spring", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await importAndOpenEpub(page, await galleryBook(page), title);
    const source = page.locator('[data-reader-spread-layer="current"] img[data-lightbox]').first();
    await source.click();
    const viewer = page.locator("dialog.wb-lightbox");
    await expect(viewer).toHaveAccessibleName("Image 1 of 3");
    await page.mouse.move(512, 384);
    await page.mouse.wheel(0, -2);
    await page.mouse.wheel(100, 0);
    await expect(viewer).toHaveAccessibleName("Image 2 of 3");
    await expect(viewer.locator("[data-current] img")).toHaveAttribute("alt", "Venus");
    expect(await viewer.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(source).toHaveCSS("opacity", "1");
  });
});

test("a chapter image focuses the viewer quietly and identifies controls on Tab", async ({
  page,
  browserName,
}) => {
  await importAndOpenEpub(page, await diagramBook(page), "A replicated write");
  const image = page
    .locator('[data-reader-spread-layer="current"] [data-reader-image-ready]')
    .first();
  const viewer = page.getByRole("dialog", { name: "Chapter image" });
  const close = viewer.getByRole("button", { name: "Close", exact: true });
  const zoom = viewer.getByRole("button", { name: "Zoom in", exact: true });
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  const quiet = async () => {
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle))
      .toBe("none");
  };
  const returned = async () => {
    await expect(viewer).toHaveCount(0);
    await expect(image).toBeFocused();
    await quiet();
  };
  // Detect even a transient jump to Close before the viewer takes focus.
  const focusedControls = await page.evaluateHandle(() => {
    const controls: string[] = [];
    document.addEventListener("focusin", ({ target }) => {
      if (target instanceof HTMLButtonElement && target.closest("dialog.wb-lightbox"))
        controls.push(target.getAttribute("aria-label") ?? "");
    });
    return controls;
  });
  await image.press("Enter");
  await expect(viewer).toBeFocused();
  await quiet();
  expect(await focusedControls.jsonValue()).toEqual([]);
  await page.keyboard.press(tab);
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Escape");
  await returned();
  // A tap following keyboard use used to inherit the ring on Close in
  // both engines, and on the returned image in mobile WebKit.
  await image.tap();
  await expect(viewer).toBeFocused();
  await quiet();
  await zoom.tap();
  await expect(viewer).toContainText("150%");
  await quiet();
  await close.tap();
  await returned();
  await image.press("Space");
  await expect(viewer).toBeFocused();
  await quiet();
  await page.keyboard.press(tab);
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("outline-style", "solid");
  await close.tap();
  await returned();
});
