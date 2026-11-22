import type { Page } from "@playwright/test";
import { expect, test } from "./helpers/fixtures";

// The keyboard dock, on Design ideas → Notes and the keyboard with its
// drawn keyboard: the note field keeps its place while the keyboard and
// the notebook change places under it.
test.use({ viewport: { width: 390, height: 844 } });

const dock = (page: Page) => page.getByRole("region", { name: "Notebook" });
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

test.beforeEach(async ({ page }) => {
  await page.goto("/debug/ideas/notes-keyboard?keyboard=drawn");
  await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "closed");
});

test("the field does not move when the notebook takes the keyboard's place", async ({
  page,
}) => {
  const closedTop = await restingTop(page);
  await field(page).click();
  await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
  const overKeyboard = await restingTop(page);
  expect(overKeyboard).toBeLessThan(closedTop - 200);
  // Under the keyboard the notebook takes no tap and shows nothing.
  const notebook = dock(page).locator(".keyboard-dock-content");
  await expect(notebook).toHaveAttribute("inert", "");
  await expect(notebook).toHaveCSS("opacity", "0");

  await page.getByRole("button", { name: "Show notebook" }).click();
  await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "panel");
  await expect(
    page.getByRole("button", { name: "Highlights", exact: true }),
  ).toBeVisible();
  expect(await restingTop(page)).toBe(overKeyboard);

  await page.getByRole("button", { name: "Show keyboard" }).click();
  await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "keyboard");
  await expect(field(page)).toBeFocused();
  expect(await restingTop(page)).toBe(overKeyboard);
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
  await page.getByRole("button", { name: "Show notebook" }).click();
  const medium = await restingTop(page);
  await page.getByRole("button", { name: "Full-height notebook" }).click();
  await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "expanded");
  expect(await restingTop(page)).toBeLessThan(medium - 200);
  await page.getByRole("button", { name: "Smaller notebook" }).click();
  expect(await restingTop(page)).toBe(medium);

  await page.mouse.click(195, 200);
  await expect(dock(page)).toHaveAttribute("data-keyboard-dock", "closed");
});
