import type { Page } from "@playwright/test";

/** agent-kit steps for the Sessions totals, from the Library. */
export default async function sessionPeriods({ page }: { page: Page }) {
  await page.getByRole("link", { name: "Journal", exact: true }).tap();
  await page.getByRole("button", { name: "Statistics", exact: true }).tap();
  await page.getByText("Typical visit").waitFor();
  for (const name of ["Week", "Month"]) {
    await page.waitForTimeout(1300);
    await page.getByRole("button", { name, exact: true }).tap();
  }
  await page.waitForTimeout(1200);
}
