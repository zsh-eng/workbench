import {
  expect,
  openAccountMenu,
  SAMPLE_BOOK_TITLE,
  test,
  waitForSheetToRest,
} from "./helpers/fixtures";
import type { Locator } from "@playwright/test";

const papers = [
  ["light", "rgb(255, 255, 255)"],
  ["flexoki-light", "rgb(255, 254, 248)"],
  ["dark", "rgb(38, 38, 40)"],
  ["flexoki-dark", "rgb(38, 37, 35)"],
  ["night", "rgb(27, 27, 28)"],
] as const;

async function material(locator: Locator, pseudo: string | null = null) {
  return locator.evaluate((el, pseudo) => {
    const style = getComputedStyle(el, pseudo);
    return [style.backgroundColor, style.boxShadow, style.backdropFilter];
  }, pseudo);
}

test("book actions and sheets stay distinct across papers, resize and interrupted edits", async ({
  page,
  localBook,
}) => {
  // The same seed gives the same sequence of widths, edits and dismissals.
  let seed = 0x5eed;
  const pick = (n: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  const book = page.getByRole("heading", { name: SAMPLE_BOOK_TITLE });
  const menu = page.getByRole("menu");
  const sheet = page.getByRole("dialog", { name: "Your rating" });
  const read = () =>
    page.evaluate(async (id) => {
      const path = "/src/lib/db.ts";
      const { getBook, getReadingStatus } = await import(path);
      return [(await getBook(id)).rating ?? null, await getReadingStatus(id)];
    }, localBook.id);
  let score: number | null = null;
  for (const [paper, fill] of papers) {
    await page.evaluate(
      ({ paper, all }) => {
        document.documentElement.classList.remove(...all);
        document.documentElement.classList.add(paper);
      },
      { paper, all: papers.map(([name]) => name) },
    );
    const dark = paper.includes("dark") || paper === "night";
    const neutral =
      paper === "night" ? "rgb(30, 30, 32)" : dark ? "rgb(41, 41, 43)" : "rgb(255, 255, 255)";
    await page.setViewportSize({ width: 820 + pick(600), height: 670 + pick(300) });
    await openAccountMenu(page);
    await expect(menu).toHaveCSS("background-color", neutral);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await book.click({ button: "right" });
    const [bg, shadow, blur] = await material(menu);
    expect([bg, blur]).toEqual([neutral, "none"]);
    expect(shadow).toContain("0px 12px 32px -8px");
    await menu.getByRole("menuitem", { name: /^(Rate book|Edit rating)/ }).click();
    await waitForSheetToRest(sheet);
    const panel = page.locator(".detent-sheet-recede");
    const [surface, cast, filter] = await material(panel, "::before");
    expect([surface, filter]).toEqual([fill, "none"]);
    expect(cast).toContain("0px 5px 24px -6px");
    if (dark) expect(cast).toContain("rgba(0, 0, 0,");
    for (let i = 0; i < 4; i++) {
      const choice = pick(6);
      if (!choice && score) {
        await sheet.getByRole("button", { name: "Clear rating" }).click();
        score = null;
      } else {
        score = choice || 1;
        const star = sheet.getByRole("button", { name: score === 1 ? "1 star" : score + " stars" });
        if (pick(2)) await star.click();
        else await star.press("Enter");
      }
    }
    await page.setViewportSize({ width: 800 + pick(500), height: 650 + pick(300) });
    if (pick(2)) await page.keyboard.press("Escape");
    else await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator(".detent-sheet-backdrop")).toHaveCount(0);
    await expect.poll(read).toEqual([score, null]);
  }
});
