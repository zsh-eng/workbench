import type { Page } from "@playwright/test";
import { expect, test, waitForReaderReady } from "./helpers/fixtures";

// The keyboard dock: Jot opens a note field on the keyboard, and a button
// beside it shows the notes in the keyboard's place, never taller. First
// its specimen, on Design ideas → Notes and the keyboard with a drawn
// keyboard; then the Reader's own Jot. This browser has no on-screen
// keyboard: `keyboard=system` has the Reader behave as a phone does, and
// without it the entries stay in view under the field.
test.use({ viewport: { width: 390, height: 844 } });

const dock = (page: Page) =>
  page.getByRole("region", { name: "Jot a note", exact: true });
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
    await page.getByRole("button", { name: "Jot", exact: true }).click();
    // Jot is for writing: the field has the keyboard at once.
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
    await expect(field(page)).toBeFocused();
  });

  test("the field does not move when the notes take the keyboard's place", async ({
    page,
  }) => {
    const overKeyboard = await restingTop(page);
    // With the keyboard up, the notes' tray is put away and takes no tap.
    const notes = dock(page).locator("[data-keyboard-dock-tray]");
    await expect(notes).toHaveAttribute("inert", "");
    await expect(notes).toBeHidden();

    await page.getByRole("button", { name: "Show notes" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    await expect(field(page)).not.toBeFocused();
    await expect(
      page.getByRole("button", { name: "Highlights", exact: true }),
    ).toBeVisible();
    expect(await restingTop(page)).toBe(overKeyboard);
    // The tray is its own surface, 8 px under the field's bar, and the
    // field's bar has none: the page shows around it.
    await expect(notes).toBeVisible();
    await expect(dock(page).locator("[data-keyboard-dock-bar]")).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    // As tall as the keyboard and no taller: the dock is all in view.
    await expect
      .poll(async () => {
        const box = (await dock(page).boundingBox())!;
        return Math.round(box.y + box.height);
      })
      .toBe(844);
    expect((await dock(page).boundingBox())!.y).toBeGreaterThan(844 / 3);

    await page.getByRole("button", { name: "Show keyboard" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
    await expect(field(page)).toBeFocused();
    expect(await restingTop(page)).toBe(overKeyboard);
  });

  test("the notes are there when the field loses its focus", async ({
    page,
  }) => {
    await field(page).blur();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
  });

  test("a note that was only written returns to the page", async ({ page }) => {
    await page.keyboard.type("A slow fall.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "hidden");
    await expect(page.getByRole("status")).toHaveText("Saved to notebook");
    // It is in the notes the next time they are looked at.
    await page.getByRole("button", { name: "Jot", exact: true }).click();
    await page.getByRole("button", { name: "Show notes" }).click();
    await expect(
      dock(page).getByRole("button").filter({ hasText: "p. " }).first(),
    ).toContainText("A slow fall.");
  });

  test("with the notes looked at, a saved note lands at their top", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Show notes" }).click();
    await page.getByRole("button", { name: "Show keyboard" }).click();
    await page.keyboard.type("Curiouser.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    await expect(field(page)).toHaveValue("");
    await expect(
      dock(page).getByRole("button").filter({ hasText: "p. " }).first(),
    ).toContainText("Curiouser.");
  });

  test("a tap on the page puts it away", async ({ page }) => {
    await page.mouse.click(195, 200);
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "hidden");
    await expect(page.getByRole("button", { name: "Jot" })).toBeVisible();
  });
});

test.describe("the Reader's Jot", () => {
  // A phone: a tap on the page shows the footer that holds Jot.
  test.use({ isMobile: true, hasTouch: true });

  async function jot(page: Page, id: string, keyboard = "") {
    await page.goto(`/reader/${id}${keyboard}`);
    await waitForReaderReady(page);
    await page.touchscreen.tap(195, 422);
    await page.getByRole("button", { name: "Jot a note" }).tap();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
    await expect(field(page)).toBeFocused();
  }

  test("Jot opens the field on the keyboard, and a written note returns to the page", async ({
    page,
    localBook,
  }) => {
    await jot(page, localBook.id, "?keyboard=system");
    // The island's composer is not there: the dock is the composer.
    await expect(page.locator("[data-notes-island]")).toHaveCount(0);
    // The entries are not drawn until they are asked for.
    await expect(
      dock(page).locator("[aria-label='Book notebook']"),
    ).toHaveCount(0);

    await page.keyboard.type("Curiouser.");
    await page.getByRole("button", { name: "Save note" }).tap();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "hidden");
    await expect(page.locator("[data-notes-island='notice']")).toContainText(
      "Saved to notebook",
    );
  });

  test("the button beside the field swaps the keyboard and the notes", async ({
    page,
    localBook,
  }) => {
    await jot(page, localBook.id, "?keyboard=system");
    const overKeyboard = await restingTop(page);
    await page.keyboard.type("Curiouser.");

    await page.getByRole("button", { name: "Show notes" }).tap();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    await expect(field(page)).not.toBeFocused();
    await expect(
      dock(page).getByRole("region", { name: "Book notebook" }),
    ).toBeVisible();
    expect(await restingTop(page)).toBe(overKeyboard);
    // The words wait in the field. Saved with the notes in view, the note
    // joins them and the dock stays.
    await expect(field(page)).toHaveValue("Curiouser.");
    await page.getByRole("button", { name: "Save note" }).tap();
    await expect(dock(page).locator("[data-note-id]")).toContainText(
      "Curiouser.",
    );
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");

    await page.getByRole("button", { name: "Show keyboard" }).tap();
    await expect(field(page)).toBeFocused();
    expect(await restingTop(page)).toBe(overKeyboard);
    // Having looked at the notes, the next note returns to them.
    await page.keyboard.type("And curiouser.");
    await page.getByRole("button", { name: "Save note" }).tap();
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
    await expect(dock(page).locator("[data-note-id]")).toHaveCount(2);
  });

  test("a tap on the page puts it away, and the Notebook is still its sheet", async ({
    page,
    localBook,
  }) => {
    await jot(page, localBook.id);
    // No on-screen keyboard came: the entries show under the field.
    await expect(
      dock(page).getByRole("region", { name: "Book notebook" }),
    ).toBeVisible();
    await page.touchscreen.tap(195, 200);
    await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "hidden");
    await expect(field(page)).toHaveCount(0);

    // The footer is back, and its Notebook is the sheet, as Reader tools'.
    await page.getByRole("button", { name: "Open notebook" }).tap();
    await expect(page.getByRole("dialog", { name: "Notebook" })).toBeVisible();
    // Put away, the dock is out of the accessibility tree.
    await expect(page.locator("[data-keyboard-dock]")).toHaveAttribute(
      "data-keyboard-dock",
      "hidden",
    );
  });

  test("the island it replaced still composes, with ?jot=island", async ({
    page,
    localBook,
  }) => {
    await page.goto(`/reader/${localBook.id}?jot=island`);
    await waitForReaderReady(page);
    await page.touchscreen.tap(195, 422);
    await page.getByRole("button", { name: "Jot a note" }).tap();
    await expect(field(page)).toBeFocused();
    await expect(page.locator("[data-notes-island='compose']")).toBeVisible();
    await expect(page.locator("[data-keyboard-dock]")).toHaveCount(0);
    await page.keyboard.type("Curiouser.");
    await page.getByRole("button", { name: "Save note" }).tap();
    await expect(page.locator("[data-notes-island='notice']")).toContainText(
      "Saved to notebook",
    );
  });
});
