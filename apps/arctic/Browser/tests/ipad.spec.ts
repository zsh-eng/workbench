import { expect, test, type Locator, type Page } from "@playwright/test";
import { addText, article, paragraphs, phone, signUp, TITLE } from "./phone";

// An iPad: WebKit with touch. Arctic shows sheets in a compact window,
// below 600 px (@workbench/elements/size-class), so an iPad shows them only
// in a narrow window beside another app, as phone sheets. From 600 px a
// control's popover or menu takes their place.
test.use({ browserName: "webkit", hasTouch: true });

test.beforeEach(async ({ context }) => {
  // iPadOS Safari reports a Mac with touch points; WebKit under Playwright
  // reports none.
  await context.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, "maxTouchPoints", {
      get: () => 5,
    }),
  );
  await signUp(context);
  const floe = article("https://example.com/floe", { title: "A floe at dawn" });
  await phone(context.request).push(floe.records);
  await addText(context.request, floe, paragraphs(12));
});

/** The sheet's layout, where its box shows, and how far it floats. */
function measure(sheet: Locator) {
  return sheet.evaluate((element) => {
    const overlay = element.closest<HTMLElement>(".detent-sheet-overlay")!;
    const box = element.closest(".detent-sheet")!.getBoundingClientRect();
    const style = getComputedStyle(overlay);
    return {
      inset: parseFloat(style.getPropertyValue("--detent-sheet-inset")),
      float: parseFloat(style.getPropertyValue("--detent-sheet-float")),
      layout: `${overlay.dataset.sheetLayout}${overlay.dataset.position === "center" ? " centred" : ""}`,
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
    };
  });
}

/** Opens a sheet and waits until it rests with focus inside. */
async function open(page: Page, trigger: Locator, name: string) {
  await trigger.click();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const overlay = document.querySelector(".detent-sheet-overlay");
        return (
          !!document.activeElement?.closest("[role=dialog]") &&
          !!overlay &&
          overlay
            .getAnimations({ subtree: true })
            .every((animation) => animation.playState !== "running")
        );
      }),
    )
    .toBe(true);
  return sheet;
}

/**
 * A swipe down. WebKit under Playwright replays no touch drag; the sheet
 * follows a trackpad's scroll as it follows a finger.
 */
async function swipeDown(page: Page, sheet: Locator) {
  const box = (await sheet.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 30);
  for (let step = 0; step < 16; step++) await page.mouse.wheel(0, -90);
  await expect(sheet).toHaveCount(0);
}

const textAndTheme = (page: Page) =>
  page
    .getByRole("navigation", { name: "Reading controls" })
    .getByRole("button", { name: "Typography" });

test("In a 500 px window, swiping down closes the phone typography sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 500, height: 1024 });
  await page.goto("/library");
  // Text and theme rests at a detent, part of it below the screen.
  await page.locator(TITLE, { hasText: "A floe at dawn" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 12.");
  const text = await open(page, textAndTheme(page), "Typography");
  expect((await measure(text)).layout).toBe("phone");
  await swipeDown(page, text);
});

for (const size of [
  { width: 678, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
])
  test(`An iPad window at ${size.width}×${size.height} can open the shelf context menu`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/library");
    await page.locator(TITLE).click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.locator(".detent-sheet-overlay")).toHaveCount(0);
  });

for (const [width, height] of [
  [768, 1024],
  [820, 1180],
  [1024, 1366],
  [1008, 532],
  [844, 390],
] as const)
  test(`At ${width}×${height} the shelf keeps the queue and settings accessible`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/library");
    await expect(page.locator(TITLE)).toHaveText("A floe at dawn");
    await expect(
      page.locator(width < 810 ? ".shelf-switch" : ".shelf-queue"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Settings", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  });
