import type { Locator, Page } from "@playwright/test";
import {
  test,
  expect,
  recordSheetMotion,
  waitForSheet,
  waitForSheetToRest,
} from "./helpers/fixtures";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

/** The bar at the top of the lab that reads the topmost sheet. */
const readout = (page: Page) => page.locator("[data-lab-readout]");

/** Opens the lab; its page loads on demand, which takes a while cold. */
async function openLab(page: Page) {
  await page.goto("/debug/sheet-lab");
  await expect(page.getByRole("heading", { name: "Sheet Lab" })).toBeVisible({
    timeout: 30_000,
  });
}

async function openScenario(page: Page, id: string, title: string) {
  await openLab(page);
  await page.locator(`[data-lab-scenario="${id}"]`).click();
  const sheet = await waitForSheet(page, title);
  await waitForSheetToRest(sheet);
  return sheet;
}

const rowIds = (sheet: Locator) =>
  sheet
    .locator("[data-lab-row]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-lab-row")));

test("Every case opens from the lab with a tap", async ({ page }) => {
  await openLab(page);
  const scenarios = page.locator("[data-lab-scenario]");
  const count = await scenarios.count();
  expect(count).toBeGreaterThanOrEqual(10);
  for (let index = 0; index < count; index++) {
    const scenario = scenarios.nth(index);
    const title = (await scenario.locator("span").first().textContent())!;
    await scenario.click();
    const sheet = await waitForSheet(page, title);
    await waitForSheetToRest(sheet);
    await expect(readout(page)).not.toHaveAttribute("data-detent", "none");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  }
});

for (const reduce of [false, true])
  test(`Rows removed one after another move the sheet once${reduce ? ", at once with reduced motion" : ""}, and Undo puts a row back`, async ({
    page,
  }) => {
    if (reduce) await page.emulateMedia({ reducedMotion: "reduce" });
    const sheet = await openScenario(page, "rows", "Rows removed quickly");
    await sheet.getByRole("button", { name: "Full height" }).click();
    await expect(readout(page)).toHaveAttribute("data-detent", "full");
    await waitForSheetToRest(sheet);
    const before = await rowIds(sheet);
    const height = await recordSheetMotion(sheet);

    await sheet.getByRole("button", { name: "Remove 3 rows" }).click();
    await expect
      .poll(async () => (await rowIds(sheet)).length)
      .toBe(before.length - 3);
    await waitForSheetToRest(sheet);
    const { tops } = await height();
    // Removing rows at full height keeps the sheet pinned cleanly.
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
    // Still in full view, and the rest keep their order.
    await expect(readout(page)).toHaveAttribute("data-detent", "full");
    expect(await rowIds(sheet)).toEqual(before.slice(3));

    // Undo brings the last row back where it was.
    await sheet.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => rowIds(sheet)).toEqual(before.slice(2));
    await waitForSheetToRest(sheet);
    await expect(readout(page)).toHaveAttribute("data-detent", "full");
    await expect(
      sheet.getByRole("textbox", { name: "Write a note" }),
    ).toBeVisible();
  });

test("A sheet at a fixed detent stays there while its content changes", async ({
  page,
}) => {
  const sheet = await openScenario(page, "fixed", "Fixed detent");
  await expect(readout(page)).toHaveAttribute("data-detent", "detent 1");
  const top = await readout(page).getAttribute("data-top");
  const motion = await recordSheetMotion(sheet);
  await sheet.getByRole("button", { name: "Add a section" }).click();
  await expect(sheet.locator("[data-lab-section]")).toHaveCount(2);
  await sheet.getByRole("button", { name: "Remove a section" }).click();
  await sheet.getByRole("button", { name: "Remove a section" }).click();
  await expect(sheet.locator("[data-lab-section]")).toHaveCount(0);
  await waitForSheetToRest(sheet);
  await expect(readout(page)).toHaveAttribute("data-detent", "detent 1");
  await expect(readout(page)).toHaveAttribute("data-top", top!);
  const { tops } = await motion();
  // It never moved by a pixel.
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
});

test("A field raises the sheet with the keyboard and returns it to its detent", async ({
  page,
}) => {
  const sheet = await openScenario(page, "keyboard", "Keyboard");
  await expect(readout(page)).toHaveAttribute("data-detent", "detent 1");
  await sheet.getByRole("button", { name: "Show keyboard" }).click();
  await expect(sheet.getByRole("textbox", { name: "Lab field" })).toBeFocused();
  await expect(readout(page)).toHaveAttribute("data-detent", "full");
  await sheet.getByRole("button", { name: "Hide keyboard" }).click();
  await expect(readout(page)).toHaveAttribute("data-detent", "detent 1");
  await expect(sheet).toBeVisible();
});

test("A sheet lands on the last detent asked for while it moves", async ({
  page,
}) => {
  const sheet = await openScenario(page, "moving", "Changes mid-move");
  await sheet.getByRole("button", { name: "Full, then medium" }).click();
  await waitForSheetToRest(sheet);
  await expect(readout(page)).toHaveAttribute("data-detent", "detent 1");
  await sheet.getByRole("button", { name: "Medium, then full" }).click();
  await waitForSheetToRest(sheet);
  await expect(readout(page)).toHaveAttribute("data-detent", "full");
  // New content during the move does not stop it short.
  await sheet.getByRole("button", { name: "Medium", exact: true }).click();
  await expect(readout(page)).toHaveAttribute("data-detent", "detent 1");
  await sheet.getByRole("button", { name: "Grow while moving" }).click();
  await waitForSheetToRest(sheet);
  await expect(readout(page)).toHaveAttribute("data-detent", "full");
});

test("A sheet floats below full height and meets the edges at full height", async ({
  page,
}) => {
  const sheet = await openScenario(page, "shape", "Shape and safe areas");
  await expect(readout(page)).toHaveAttribute("data-shape", "float");
  const box = () =>
    sheet.evaluate((element) => {
      const overlay = element.closest<HTMLElement>(".detent-sheet-overlay")!;
      const style = getComputedStyle(overlay);
      return {
        float: Number(style.getPropertyValue("--detent-sheet-float")),
        full: overlay.hasAttribute("data-sheet-full"),
      };
    });
  await expect.poll(box).toEqual({ float: 1, full: false });
  await sheet.getByRole("button", { name: "Full height" }).click();
  await expect(readout(page)).toHaveAttribute("data-detent", "full");
  await expect.poll(box).toEqual({ float: 0, full: true });
  await sheet.getByRole("button", { name: "Small" }).click();
  await expect(readout(page)).toHaveAttribute("data-detent", "detent 1");
  await expect.poll(box).toEqual({ float: 1, full: false });
});

test("A list blocks native vertical scroll below full height and contains overscroll at full height", async ({
  page,
}) => {
  const sheet = await openScenario(page, "long", "Long list");
  const state = () =>
    sheet.evaluate((element) => {
      const overlay = element.closest<HTMLElement>(".detent-sheet-overlay")!;
      const list = element.querySelector<HTMLElement>("[data-detent-scroll]")!;
      const listStyle = getComputedStyle(list);
      return {
        full: overlay.hasAttribute("data-sheet-full"),
        touchAction: listStyle.touchAction,
        overscroll: listStyle.overscrollBehaviorY,
      };
    });
  await expect
    .poll(state)
    .toEqual({ full: false, touchAction: "pan-x", overscroll: "contain" });
  await sheet.getByRole("button", { name: "Full height" }).click();
  await waitForSheetToRest(sheet);
  await expect
    .poll(state)
    .toEqual({ full: true, touchAction: "auto", overscroll: "contain" });

  await sheet.getByRole("button", { name: "Medium", exact: true }).click();
  await waitForSheetToRest(sheet);
  await expect
    .poll(state)
    .toEqual({ full: false, touchAction: "pan-x", overscroll: "contain" });
});

// A leaving sheet rests just below the screen. Its exit once took that for
// a sheet still on screen and sent it out again, without end, when Escape
// closed it from full height.
test("Escape closes a sheet with detents from each detent and from full height, without an error", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const [rest, detent] of [
    ["Small", "detent 1"],
    ["Medium", "detent 2"],
    ["Full height", "full"],
  ] as const) {
    const sheet = await openScenario(page, "shape", "Shape and safe areas");
    await sheet.getByRole("button", { name: rest, exact: true }).click();
    await expect(readout(page)).toHaveAttribute("data-detent", detent);
    await waitForSheetToRest(sheet);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(readout(page)).toHaveAttribute("data-detent", "none");
  }
  expect(errors).toEqual([]);
});

test("A sheet over a sheet goes back to the one below", async ({ page }) => {
  const lower = await openScenario(page, "stacked", "Sheet over a sheet");
  await lower.getByRole("button", { name: "Open a sheet over this" }).click();
  const upper = await waitForSheet(page, "Upper sheet");
  await waitForSheetToRest(upper);
  await expect(page.getByRole("dialog")).toHaveCount(2);
  await upper.getByRole("button", { name: "Back to the lower sheet" }).click();
  await expect(upper).toBeHidden();
  await expect(lower).toBeVisible();
});
