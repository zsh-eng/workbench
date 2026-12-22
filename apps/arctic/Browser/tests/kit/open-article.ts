import type { KitContext } from "../../../../../packages/agent-kit/kit";
import { TITLE } from "../phone";

export default async function openArticle({ page }: KitContext) {
  const title = page.locator(TITLE, { hasText: "A floe at dawn" }).first();
  await title.waitFor();
  await page.waitForTimeout(900);
  await title.click();
  await page.locator(".prose p").first().waitFor();
  await page.waitForTimeout(2200);
}
