import type { KitContext } from "./kit";

/** A real worker, sample documents and no network services. Run from either study route. */
export default async function searchStudy({ page }: KitContext) {
  const mobile = await page.evaluate(() => matchMedia("(pointer:coarse)").matches);
  const book = new URL(page.url()).pathname.includes("reader");
  const wait = (ms: number) => page.waitForTimeout(ms);
  const field = page.getByRole("combobox");
  const rows = page.getByRole("option");
  const current = page.locator(".within mark[data-current]");
  const input = page.getByRole("searchbox");
  const settle = async () => page.locator('#results[aria-busy="false"]').waitFor();
  const term = book ? "time" : "light";
  await field.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await wait(480);
  if (mobile) await field.tap();
  else await page.keyboard.press("/");
  await field.pressSequentially(term, { delay: 72 });
  await settle();
  await wait(940);
  if (mobile) await rows.first().tap();
  else {
    await field.press("ArrowDown");
    await wait(800);
    await field.press("ArrowUp");
    await wait(620);
    await field.press("Enter");
  }
  await current.waitFor();
  const status = page.locator(".within [role=status]");
  if ((await status.innerText()) !== (book ? "2 / 3" : "2 / 2"))
    throw Error("Did not preserve ranked match");
  await wait(1000);
  if (mobile) await page.getByRole("button", { name: "Next match" }).tap();
  else await page.keyboard.press("Enter");
  await wait(1000);
  if ((await status.innerText()) !== (book ? "3 / 3" : "1 / 2"))
    throw Error("Find did not advance");
  if (mobile) await page.getByRole("button", { name: "Back to results" }).tap();
  else await page.keyboard.press("Escape");
  await field.waitFor();
  if ((await field.inputValue()) !== term) throw Error("Lost search");
  await wait(640);
  await field.fill(book ? '"in the woods"' : '"the light"');
  await settle();
  await wait(1100);
  if (mobile) await rows.first().tap();
  else await field.press("Enter");
  await input.waitFor();
  await current.waitFor();
  await wait(1200);
}
