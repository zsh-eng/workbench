import type { KitContext } from "../../../../../packages/agent-kit/kit";

/**
 * agent-kit `--steps`, after `preview-account.ts`: saves `{link}` with the
 * Save a link field and waits until its page's preview has arrived.
 */
export default async function saveLink({ page, vars }: KitContext) {
  await page.locator(".shelf-row").first().waitFor();
  await page.waitForTimeout(600);
  await page.getByRole("searchbox").fill(vars.link!);
  await page.getByRole("button", {name:"Save link"}).click();
  await page
    .locator(".shelf-main .shelf-link strong", {
      hasText: "The quiet clock of sea ice",
    })
    .waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1200);
}
