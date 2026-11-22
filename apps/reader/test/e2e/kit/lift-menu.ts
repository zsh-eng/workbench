import type { Page } from "@playwright/test";
import { touchAndHold } from "../helpers/library-books";

/**
 * agent-kit `--steps`: a long press on a book in the Library opens its lift
 * menu. `LIFT_BOOK` names the book (Moby-Dick). `LIFT_ACTION` names a row
 * to tap once the menu rests, for example "Finished"; `LIFT_DISMISS=1`
 * taps the page instead. Without either the menu stays open. `LIFT_THEN`
 * names a second row, tapped while the first one's toast is still up.
 * `LIFT_LAYOUT=list` shows the Library as a list first, and `LIFT_THEME`
 * (dark, night, flexoki-light, flexoki-dark) puts the page on that paper.
 */
export default async function liftMenu({ page }: { page: Page }) {
  const title = process.env.LIFT_BOOK ?? "Moby-Dick";
  const list = process.env.LIFT_LAYOUT === "list";
  const theme = process.env.LIFT_THEME;
  if (theme)
    await page.evaluate((theme) => {
      const root = document.documentElement;
      root.classList.remove(
        "light",
        "dark",
        "night",
        "flexoki-light",
        "flexoki-dark",
      );
      root.classList.add(theme);
    }, theme);
  if (list) {
    await page
      .getByRole("button", { name: "Sort and layout", exact: true })
      .tap();
    await page.getByRole("menuitemradio", { name: "List", exact: true }).tap();
    await page.keyboard.press("Escape");
  }
  // The import's own toast leaves first.
  const added = page.getByText(/^Added \d+ books\.$/);
  await added.waitFor({ timeout: 8000 }).catch(() => {});
  await added.waitFor({ state: "hidden" });
  const link = page
    .getByRole("link", { name: `Open ${title}`, exact: true })
    .first();
  await link.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  // A cover lifts by itself; a row of the list lifts whole.
  await touchAndHold(page, list ? link : link.locator("[data-lift-preview]"));
  await page.getByRole("menu").waitFor();
  await page.waitForTimeout(900);
  const action = process.env.LIFT_ACTION;
  const then = process.env.LIFT_THEN;
  if (action) {
    await page.getByRole("menu").getByText(action, { exact: true }).tap();
    if (then) {
      // A second action, while the first one's toast is still up.
      await page.getByRole("menu").waitFor({ state: "hidden" });
      await touchAndHold(
        page,
        list ? link : link.locator("[data-lift-preview]"),
      );
      await page.getByRole("menu").waitFor();
      await page.waitForTimeout(600);
      await page.getByRole("menu").getByText(then, { exact: true }).tap();
    }
    await page.waitForTimeout(Number(process.env.LIFT_AFTER ?? 1600));
  } else if (process.env.LIFT_DISMISS) {
    await page.touchscreen.tap(195, 60);
    await page.waitForTimeout(700);
  }
}
