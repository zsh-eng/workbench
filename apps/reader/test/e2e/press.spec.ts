import { test } from "./helpers/profile-test";
import {
  expect,
  openLocalBook,
  openReaderTool,
  turnPastCover,
  waitForSheet,
  waitForSheetToRest,
} from "./helpers/fixtures";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("Contents has a real, reachable surface on first open and after Back", async ({
  page,
  localBook,
}) => {
  await openLocalBook(page, localBook.id);
  await turnPastCover(page);
  await page.touchscreen.tap(195, 422);
  const contents = await openReaderTool(page, /Contents/, "Contents");
  await expect(contents).toBeInViewport();
  await expect
    .poll(() =>
      contents.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return Math.min(r.height, innerHeight - r.top) / innerHeight;
      }),
    )
    .toBeCloseTo(0.55, 1);
  await contents.getByRole("button", { name: "Back to reader tools" }).tap();
  await expect(contents).toBeHidden();
  const tools = await waitForSheet(page, "Reader tools");
  await tools.getByRole("button", { name: "Contents", exact: true }).tap();
  const again = await waitForSheet(page, "Contents");
  const chapter = again
    .getByRole("button")
    .filter({ hasText: /Pool of Tears/i })
    .first();
  await chapter.tap();
  await expect(chapter).toHaveAttribute("aria-current", "location");
});

test("holding just inside either edge keeps the click on its original control", async ({
  page,
}) => {
  for (const [route, label] of [
    ["library?state=arrived", /Read now/],
    ["sheets?state=contents", /Chapter 3\./],
    ["reader?state=search", /Books are the treasured/],
    ["reader?state=search", /corrosion of time/],
    ["sessions?state=timeline", /Middlemarch/],
  ] as const) {
    if (route.startsWith("sessions")) await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/design/frame/" + route);
    const button = page.getByRole("button", { name: label }).filter({ hasText: label }).first();
    await expect(button).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await waitForSheetToRest(button);
    if (route.startsWith("reader")) await expect(button).toHaveAttribute("data-press", "ink");
    await button.evaluate((el) => {
      document.addEventListener(
        "click",
        (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (el.contains(e.target as Node))
            el.setAttribute("data-clicks", String(Number(el.getAttribute("data-clicks")) + 1));
        },
        true,
      );
    });
    const box = (await button.boundingBox())!;
    for (const [index, dx] of [2, box.width - 2].entries()) {
      await page.mouse.move(box.x + dx, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(210);
      expect((await button.boundingBox())?.width).toBeCloseTo(box.width, 1);
      await page.mouse.up();
      await expect(button).toHaveAttribute("data-clicks", String(index + 1));
    }
  }
});

test("a hold scales the face only and reduced motion leaves the face still", async ({ page }) => {
  await page.goto("/design/frame/sheets?state=tools");
  const tools = await waitForSheet(page, "Reader tools");
  const button = tools.getByRole("button", { name: "Appearance", exact: true });
  const face = button.locator("[data-press-face]");
  const bounds = (await button.boundingBox())!;
  const width = async () => (await face.boundingBox())!.width;
  const rest = await width();
  for (const mode of ["no-preference", "reduce"] as const) {
    await page.emulateMedia({ reducedMotion: mode });
    await tools.getByRole("button", { name: "Notebook", exact: true }).focus();
    await page.mouse.move(bounds.x + 22, bounds.y + 24);
    await page.mouse.down();
    await page.waitForTimeout(230);
    expect(await width()).toBeCloseTo(rest * (mode === "reduce" ? 1 : 0.97), 1);
    expect((await button.boundingBox())!.width).toBeCloseTo(bounds.width, 1);
    await page.mouse.move(2, 2);
    await page.mouse.up();
    await expect.poll(width).toBeCloseTo(rest, 1);
    await expect(tools).toBeInViewport();
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await button.focus();
  await page.keyboard.down("Space");
  await expect.poll(width).toBeCloseTo(rest * 0.97, 1);
  await page.keyboard.up("Space");
  await expect(page.getByRole("dialog", { name: "Appearance" })).toBeInViewport();
});

test("Journal scrubs to a reading day once and keyboard arrows skip gaps", async ({ page }) => {
  await page.goto("/design/frame/sessions?state=month");
  const bars = page.getByRole("button", { name: /^Visits on / });
  await bars.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(bars.nth(1)).toBeFocused();
  const a = (await bars.first().boundingBox())!,
    b = (await bars.nth(4).boundingBox())!;
  if (page.context().browser()?.browserType().name() === "chromium") {
    const touch = await page.context().newCDPSession(page);
    const x = a.x + a.width / 2,
      y = a.y + 40;
    const send = (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      clientX = x,
      clientY = y,
    ) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchStart" || type === "touchMove" ? [{ x: clientX, y: clientY }] : [],
      });
    await send("touchStart");
    await send("touchMove", x, y - 45);
    await send("touchEnd");
    await expect(bars.first()).toHaveAttribute("aria-pressed", "false");
    await bars.nth(4).scrollIntoViewIfNeeded();
    const from = (await bars.first().boundingBox())!;
    const rowY = from.y + 60;
    await send("touchStart", x, rowY);
    await send("touchMove", x + 21, rowY);
    await send("touchCancel");
    await expect(bars.first()).toHaveAttribute("aria-pressed", "false");
    await send("touchStart", x, rowY);
    await send("touchMove", x + 20, rowY);
    await send("touchMove", b.x + b.width / 2, rowY);
    await send("touchEnd");
    await touch.detach();
  } else {
    await page.mouse.move(a.x + a.width / 2, a.y + 40);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + 40, { steps: 10 });
    await page.mouse.up();
  }
  await expect(bars.nth(4)).toHaveAttribute("aria-pressed", "true");
  await expect(bars.first()).toHaveAttribute("aria-pressed", "false");
});
