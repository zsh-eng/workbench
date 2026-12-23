import type { Page } from "@playwright/test";

/** Start in the Library with kit/highlight-books.ts. */
export default async function highlightViews({ page }: { page: Page }) {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const linger = () => page.waitForTimeout(900);
  await page.getByRole("link", { name: "Highlights", exact: true }).tap();
  const walden = page.locator("[data-book]").filter({ hasText: "Walden" });
  await walden.waitFor();
  await page.locator("[data-book] img").nth(2).waitFor({ timeout: 5000 });
  await linger();
  await walden.tap();
  await linger();
  await button("Books").tap();
  await linger();
  await button("Passages").tap();
  await linger();
  await button("Recent").tap();
  await linger();
  await button("Books").tap();
  await linger();
  await button("Account").tap();
  await linger();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).tap();
  await linger();
  await page.touchscreen.tap(22, 410);
  await linger();
}
