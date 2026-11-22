import type { Page } from "@playwright/test";
import {
  expect,
  openReaderTools,
  test,
  waitForReaderReady,
} from "./helpers/fixtures";

// The keyboard dock: the note field keeps its place while the keyboard
// and the notebook change places under it. First its specimen, on Design
// ideas → Notes and the keyboard with a drawn keyboard; then the Reader's
// own Notebook with `?notebook=dock`, where this browser has no on-screen
// keyboard and the entries stay in view under the field.
test.use({ viewport: { width: 390, height: 844 } });

const dock = (page: Page) =>
  page.getByRole("region", { name: "Notebook", exact: true });
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Write a note" });
/** The field's top once the dock has come to rest. */
async function restingTop(page: Page) {
  let last = -1;
  await expect
    .poll(async () => {
      const top = (await field(page).boundingBox())!.y;
      const still = top === last;
      last = top;
      return still;
    })
    .toBe(true);
  return last;
}

test.describe("the specimen", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/debug/ideas/notes-keyboard?keyboard=drawn");
    // It opens as the Notebook does: the entries under the field.
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
  });

  test("the field does not move when the keyboard takes the notebook's place", async ({
    page,
  }) => {
    const overNotes = await restingTop(page);
    await expect(
      page.getByRole("button", { name: "Highlights", exact: true }),
    ).toBeVisible();

    await field(page).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
    expect(await restingTop(page)).toBe(overNotes);
    // Under the keyboard the notebook takes no tap and shows nothing.
    const notebook = dock(page).locator(".keyboard-dock-content");
    await expect(notebook).toHaveAttribute("inert", "");
    await expect(notebook).toHaveCSS("opacity", "0");

    await page.getByRole("button", { name: "Show notebook" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    await expect(
      page.getByRole("button", { name: "Highlights", exact: true }),
    ).toBeVisible();
    expect(await restingTop(page)).toBe(overNotes);

    await page.getByRole("button", { name: "Show keyboard" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
    await expect(field(page)).toBeFocused();
    expect(await restingTop(page)).toBe(overNotes);
  });

  test("the notebook is there again when the field loses its focus", async ({
    page,
  }) => {
    await field(page).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
    await field(page).blur();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
  });

  test("saving a note puts the keyboard away, with the note at the top of the notebook", async ({
    page,
  }) => {
    await field(page).click();
    await page.keyboard.type("A slow fall.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    await expect(field(page)).toHaveValue("");
    await expect(
      dock(page).getByRole("button").filter({ hasText: "p. " }).first(),
    ).toContainText("A slow fall.");
  });

  test("the notebook opens to full height and a tap on the page puts it away", async ({
    page,
  }) => {
    const medium = await restingTop(page);
    await page.getByRole("button", { name: "Full-height notebook" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "expanded");
    expect(await restingTop(page)).toBeLessThan(medium - 200);
    await page.getByRole("button", { name: "Smaller notebook" }).click();
    expect(await restingTop(page)).toBe(medium);

    await page.mouse.click(195, 200);
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "hidden");
    await page.getByRole("button", { name: "Open notebook" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
  });
});

test.describe("the Reader's Notebook", () => {
  // A phone: a tap on the page shows the header that opens Reader tools.
  test.use({ isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page, localBook }) => {
    await page.goto(`/reader/${localBook.id}?notebook=dock`);
    await waitForReaderReady(page);
    await page.touchscreen.tap(195, 422);
    const tools = await openReaderTools(page);
    await tools.getByRole("button", { name: "Notebook", exact: true }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    // Reader tools close for it; until they are gone they take the taps.
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("it is a dock, not a sheet, and Reader tools close for it", async ({
    page,
  }) => {
    const overNotes = await restingTop(page);

    await field(page).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
    expect(await restingTop(page)).toBe(overNotes);
    await page.keyboard.type("Curiouser.");
    await page.getByRole("button", { name: "Save note" }).click();

    // The keyboard gives way to the entries, the note among them.
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    await expect(dock(page).locator("[data-note-id]")).toContainText(
      "Curiouser.",
    );
    await expect(field(page)).toHaveValue("");
    expect(await restingTop(page)).toBe(overNotes);

    await page.getByRole("button", { name: "Show keyboard" }).click();
    await expect(field(page)).toBeFocused();
    await page.getByRole("button", { name: "Show notebook" }).click();
    await expect(field(page)).not.toBeFocused();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
  });

  test("a tap on the page puts it away", async ({ page }) => {
    await page.touchscreen.tap(195, 200);
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "hidden");
    await expect(field(page)).toHaveCount(0);
  });
});
