import type { Page } from "@playwright/test";
import { touchAndHold } from "../helpers/library-books";

/** Run with kit/highlight-books.ts and a phone viewport. */
export default async function bookRating({ page }: { page: Page }) {
  const pause = () => page.waitForTimeout(850);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  if (
    await page.evaluate(
      () =>
        matchMedia("(prefers-color-scheme: dark)").matches &&
        !document.documentElement.classList.contains("dark"),
    )
  ) {
    await button("Account").tap();
    await page.getByRole("menuitemradio", { name: "Dark", exact: true }).tap();
    await pause();
    if (
      await page
        .getByRole("menuitemradio", { name: "Dark", exact: true })
        .isVisible()
    ) {
      await page.touchscreen.tap(22, 410);
    }
  }
  const walden = page
    .getByRole("link", { name: "Open Walden", exact: true })
    .first();
  const hold = async () => {
    const cover = walden.locator("[data-lift-preview]");
    await cover.waitFor();
    await pause();
    await touchAndHold(page, cover);
    await pause();
  };
  await hold();
  await page
    .getByRole("menuitemradio", { name: "Finished", exact: true })
    .tap();
  await pause();
  await button("4 stars").tap();
  await pause();
  await hold();
  await page.getByRole("menuitem", { name: "Edit rating…" }).tap();
  await pause();
  const drag = await touchAndHold(page, button("2 stars"), {
    lift: false,
    hold: 80,
  });
  for (const score of [2, 3, 4, 5]) {
    const box = (await button(`${score} stars`).boundingBox())!;
    await drag({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.waitForTimeout(210);
  }
  await drag();
  await pause();
  await button("Clear rating").tap();
  await pause();
  await button("5 stars").tap();
  await pause();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
  await pause();
}
