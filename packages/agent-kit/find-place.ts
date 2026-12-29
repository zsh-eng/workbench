import assert from "node:assert/strict";
import type { KitContext } from "./kit";

/** Entry, short queries, scoped Find, then back to the original reading position. */
export default async function findPlace({ page }: KitContext) {
  const reader = page.url().includes("/reader/");
  const mobile = await page.evaluate(() => matchMedia("(pointer:coarse)").matches);
  const wait = (n: number) => page.waitForTimeout(n);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const tap = async (el: ReturnType<typeof button>) => (mobile ? el.tap() : el.click());
  const shelf = page.locator(".home .cover").first();
  await shelf.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await wait(650);
  await tap(page.locator(".launch"));
  const input = page.getByRole("combobox");
  const results = page.locator("#results");
  await input.waitFor();
  const before = await results.innerHTML();
  await input.fill("c");
  await wait(640);
  assert.equal(await results.innerHTML(), before);
  await input.pressSequentially(reader ? "or" : "ol", { delay: 130 });
  await results.locator("mark").first().waitFor();
  await wait(900);
  await tap(button(reader ? "Back to Library" : "Back to Inbox"));
  await shelf.waitFor();
  await wait(510);
  await tap(shelf);
  const trigger = button(reader ? "Find in this book" : "Find in this article");
  await trigger.waitFor();
  await wait(880);
  const prose = page.locator(".within .reading");
  const top = await prose.evaluate((el) => el.scrollTop);
  if (mobile) await tap(trigger);
  else await page.keyboard.press("Control+f");
  const field = page.getByRole("searchbox");
  await field.waitFor();
  await wait(480);
  await field.pressSequentially(reader ? "time" : "light", { delay: 105 });
  const list = page.locator('.occurrences[aria-busy="false"]');
  await list.locator("mark").first().waitFor();
  await wait(1000);
  if (reader) {
    await tap(button("Match case"));
    await list.waitFor();
    assert.equal(await list.locator("button").count(), 1);
    await wait(900);
    await tap(button("Match case"));
    await wait(610);
    await tap(button("This chapter"));
    await wait(800);
    await tap(button("Avoid spoilers"));
    await list.waitFor();
    assert(!(await prose.textContent())?.includes("morning star"));
    await wait(1000);
  }
  await tap(list.locator("button").last());
  await prose.locator("mark[data-current]").waitFor();
  await wait(1250);
  if (!reader) {
    await tap(button("Previous match"));
    await wait(800);
  }
  await tap(button("Close search"));
  await trigger.waitFor();
  await wait(770);
  assert(Math.abs((await prose.evaluate((el) => el.scrollTop)) - top) < 2);
}
