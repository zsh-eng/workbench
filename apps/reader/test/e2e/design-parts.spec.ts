import type { Locator } from "@playwright/test";
import { expect, test } from "./helpers/fixtures";

// The Design page's Parts: a public bento of Reader's real components on
// sample data. Each test is a fresh context, so it is signed out and has no
// Debug mode. The pen is the real pen: nothing here mocks it.

const TILES = [
  "Elements",
  "The pen",
  "Reading",
  "Inks",
  "Paper",
  "Greys",
  "Light, dark, system",
  "Signature",
  "Type",
  "Pen marks",
  "Controls",
  "Motion",
  "Page ruler",
  "Numbers",
  "Sheets",
  "Notices",
  "Covers",
];

test.use({
  viewport: { width: 1440, height: 900 },
  isMobile: false,
  hasTouch: false,
});

/** The clip paths of the pen's strokes in a part of the page, in order. */
function clipsOf(part: Locator) {
  return part.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>(".reader-marker-ink")].map((ink) => ink.style.clipPath),
  );
}

test("Parts opens signed out and shows each of its tiles", async ({ page }) => {
  await page.goto("/design");
  await expect(page).toHaveTitle("Parts · Reader design");
  await expect(page.getByRole("heading", { name: "Elements", level: 1 })).toBeVisible();
  for (const name of TILES)
    await expect(page.getByRole("region", { name, exact: true }), name).toBeVisible();
});

test("/debug/elements opens Design", async ({ page }) => {
  await page.goto("/debug/elements");
  await expect(page).toHaveURL(/\/design$/);
  await expect(page.getByRole("heading", { name: "Elements", level: 1 })).toBeVisible();
});

test("the pen's switch changes its specimens, and Tune changes its hand", async ({ page }) => {
  await page.goto("/design");
  const pen = page.getByRole("region", { name: "The pen", exact: true });
  const specimens = pen.locator("[data-pen-view]");
  // Plain is the page's own fill; the pen draws the other three nibs.
  await expect.poll(async () => (await clipsOf(specimens)).length).toBe(3);
  const nibs = await clipsOf(specimens);
  expect(new Set(nibs).size, "each nib draws its own stroke").toBe(3);

  // Mark: one nib, its three marks.
  await pen
    .getByRole("group", { name: "Show the pen’s" })
    .getByRole("button", { name: "Mark", exact: true })
    .click();
  await expect(specimens).toHaveAttribute("data-pen-view", "mark");
  await expect
    .poll(async () => {
      const marks = await clipsOf(specimens);
      return {
        strokes: marks.length,
        shapes: new Set(marks).size,
        asNibs: marks.every((clip, index) => clip === nibs[index]),
      };
    })
    .toEqual({ strokes: 3, shapes: 3, asNibs: false });

  // Tune opens in place and takes the keyboard.
  const tuneButton = pen.getByRole("button", { name: "Tune" });
  await tuneButton.click();
  const tune = page.getByRole("region", { name: "Tune the pen" });
  await expect(tune).toBeVisible();
  await expect(tune.getByRole("button", { name: "Copy values" })).toBeFocused();
  await expect.poll(async () => (await clipsOf(tune)).length).toBeGreaterThan(0);
  const readers = await clipsOf(tune);

  // A ruler is a range input: arrows step it, End takes it to its last.
  const edge = tune.getByRole("slider", { name: "Edge" });
  await edge.focus();
  await page.keyboard.press("ArrowRight");
  await expect(edge).toHaveAttribute("aria-valuetext", "1.5 px");
  const cut = tune.getByRole("slider", { name: "Cut" });
  await cut.focus();
  await page.keyboard.press("End");
  await expect(cut).toHaveAttribute("aria-valuetext", "40° ± 4°");
  await expect.poll(() => clipsOf(tune)).not.toEqual(readers);

  await tune.getByRole("button", { name: "Reset to Reader’s" }).click();
  await expect(cut).toHaveAttribute("aria-valuetext", "12° ± 4°");
  await expect(edge).toHaveAttribute("aria-valuetext", "1.4 px");
  await expect.poll(() => clipsOf(tune)).toEqual(readers);

  // Done closes it and gives the keyboard back to Tune.
  await tune.getByRole("button", { name: "Done" }).click();
  await expect(tune).toBeHidden();
  await expect(tuneButton).toBeFocused();

  // So does Escape.
  await page.keyboard.press("Enter");
  await expect(tune).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tune).toBeHidden();
  await expect(tuneButton).toBeFocused();
});

test("the phone's page keeps its marks when Parts opens again", async ({ page }) => {
  await page.goto("/design");
  const phone = page.getByRole("group", { name: "Reader, on a phone" });
  await expect.poll(async () => (await clipsOf(phone)).length).toBeGreaterThan(0);
  // Back on Parts without a reload, the fonts are ready when it mounts.
  const pages = page.getByRole("navigation", { name: "Design pages" });
  await pages.getByRole("link", { name: "Screens" }).click();
  await expect(page).toHaveURL(/\/design\/screens$/);
  await pages.getByRole("link", { name: "Parts" }).click();
  await expect.poll(async () => (await clipsOf(phone)).length).toBeGreaterThan(0);
});

test("with reduced motion, the pen draws its marks still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/design");
  const pen = page.getByRole("region", { name: "The pen", exact: true });
  await pen.getByRole("button", { name: "Tune" }).click();
  const tune = page.getByRole("region", { name: "Tune the pen" });
  await expect.poll(async () => (await clipsOf(tune)).length).toBeGreaterThan(0);
  expect(await tune.evaluate((root) => root.getAnimations({ subtree: true }).length)).toBe(0);
});

test("Controls show the app's own hover and focus without a pointer", async ({ page }) => {
  await page.goto("/design");
  const tile = page.getByRole("region", { name: "Controls", exact: true });
  const states = tile.getByRole("group", { name: "Show controls" });
  const links = tile.getByRole("navigation").getByRole("link");
  const colourOf = (index: number) =>
    links.nth(index).evaluate((link) => getComputedStyle(link).color);
  const ringOf = (index: number) =>
    links.nth(index).evaluate((link) => getComputedStyle(link).boxShadow);
  const chosen = await colourOf(0);
  const resting = await colourOf(1);
  expect(resting).not.toBe(chosen);

  await states.getByRole("button", { name: "Hover", exact: true }).click();
  await expect.poll(() => colourOf(1)).toBe(chosen);
  expect(await colourOf(2), "only the one control").toBe(resting);

  await states.getByRole("button", { name: "Focus", exact: true }).click();
  await expect.poll(() => ringOf(1)).not.toBe("none");
  await expect.poll(() => colourOf(1)).toBe(resting);

  await states.getByRole("button", { name: "Rest", exact: true }).click();
  await expect.poll(() => ringOf(1)).toBe("none");
});

test("Parts takes the board's 12 columns wide and one column on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/design");
  const hero = page.getByRole("region", { name: "Elements", exact: true });
  await expect(hero).toBeVisible();
  const columns = () =>
    hero.evaluate(
      (tile) => getComputedStyle(tile.parentElement!).gridTemplateColumns.split(" ").length,
    );
  expect(await columns()).toBe(12);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(columns).toBe(1);
  // Nothing scrolls sideways, and the covers and the open page come first.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  const order = await hero.evaluate((tile) =>
    [...tile.parentElement!.children].slice(0, 3).map((child) => child.getAttribute("aria-label")),
  );
  expect(order).toEqual(["Elements", "Covers", "Reading"]);
});

test("covers use Library motion and open a hinged preview on the board", async ({ page }) => {
  await page.goto("/design");
  const covers = page.getByRole("region", { name: "Covers", exact: true });
  const jacket = covers.locator('[data-jacket="quiet"]').first();
  await covers.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await jacket.hover();
  await expect(jacket).toHaveAttribute("data-tilting", "");
  await jacket.click();
  const preview = covers.locator('[data-jacket="hinge"]');
  await preview.hover({ position: { x: 45, y: 78 } });
  await expect(preview).toHaveAttribute("data-tilting", "");
  await covers.getByRole("button", { name: "Wells" }).click();
  await expect(preview.locator("img")).toHaveAttribute("src", /time-machine/);
  await preview.click();
  await expect(covers.locator('[data-jacket="quiet"]')).toHaveCount(3);
  const cover = covers.getByRole("button", { name: "Preview Walden" });
  await cover.press("Space");
  await expect(covers.getByRole("button", { name: "Return to covers" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cover).toBeFocused();
  await covers.getByRole("button", { name: "Arrival" }).click();
  await expect(covers.getByRole("button", { name: "Arrival" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page).toHaveURL(/\/design$/);
});

test("the Walden note and the page ruler return to the sample place", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/design");
  const phone = page.getByRole("group", { name: "Reader, on a phone" });
  await phone.getByRole("button", { name: "Read endnote 1" }).click();
  await expect(phone.getByText(/Homer’s/)).toBeVisible();
  await expect(phone.getByRole("button", { name: "Return to page 74" })).toBeFocused();
  await phone.getByRole("button", { name: "Return to page 74" }).click();
  await expect(phone.getByRole("button", { name: "Read endnote 1" })).toBeFocused();
  const ruler = page.getByRole("region", { name: "Page ruler" });
  await ruler.getByRole("button", { name: "Return to page 74" }).click();
  await expect(ruler.getByRole("slider")).toHaveValue("74");
  await expect(ruler.locator(".reader-return")).toHaveAttribute("data-side", "right");
  await ruler.getByRole("slider").press("ArrowRight");
  await expect(ruler.getByRole("slider")).toHaveValue("75");
  await expect(ruler.locator(".reader-return")).toHaveAttribute("data-side", "left");
});

test("Notices use sample devices, real actions and the Undo countdown", async ({ page }) => {
  await page.goto("/design");
  const tile = page.getByRole("region", { name: "Notices" });
  const bar = page.locator(".lift-toast").filter({ has: page.locator("button") });
  await tile.getByRole("button", { name: "Next device" }).click();
  await expect(tile.locator("[data-device-model=iphone] img")).toHaveJSProperty(
    "naturalWidth",
    320 * 36,
  );
  await tile.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(bar).toContainText("Resumed from your iPhone");
  await expect(bar.locator("[data-device-model=iphone] img")).toBeVisible();
  await expect(bar.locator("[data-device-model=iphone] img")).toHaveJSProperty(
    "naturalWidth",
    128 * 36,
  );
  await bar.getByRole("button", { name: "Undo" }).click();
  await expect(tile).toContainText("p. 74");
  await tile.getByRole("button", { name: "Continue" }).click();
  await bar.getByRole("button", { name: "Continue" }).click();
  await expect(tile).toContainText("p. 138");
  await tile.getByRole("button", { name: "Note deleted" }).click();
  await expect(bar.locator(".wb-countdown")).toBeVisible();
  await bar.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".lift-toast").filter({ hasText: "Restored" })).toBeVisible();
  await tile.getByRole("button", { name: "Offline" }).click();
  await expect(
    page.locator(".lift-toast").filter({ hasText: "Reader is ready offline." }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Screens", exact: true }).click();
  await expect(page.locator(".lift-toast")).toHaveCount(0);
});
