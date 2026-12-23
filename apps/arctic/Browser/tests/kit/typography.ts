import { expect, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

// Run with kit shot on the preview server to check the actual file as well.
export default async function ({ page }: { page: Page }) {
  await page.goto(pathToFileURL(resolve("arctic-study.local/index.html")).href);
  const width = page.viewportSize()!.width;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const pick = button("Choose article");
  const type = button("Typography");
  await page.locator(".prose").waitFor();
  await page.evaluate(() => document.fonts.ready);
  const out = (name: string) =>
    resolve("arctic-study.local/" + name + "-" + width + ".png");
  const themes = page.getByRole("button", { name: /Reading theme,/ });
  await expect(themes).toHaveText("Daily");
  const dark = await page.evaluate(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  await page.screenshot({ path: out(dark ? "daily-dark" : "daily") });
  const initialY = (await themes.boundingBox())!.y;
  await themes.click();
  await page.waitForTimeout(240);
  const popup = (await page.locator(".theme-menu").boundingBox())!;
  expect(Math.abs(popup.x + popup.width / 2 - width / 2)).toBeLessThan(1);
  await page.screenshot({ path: out("themes") });
  await button("Folio").click();
  for (const title of ["Folio", "Dispatch", "Manual"]) {
    if (title !== "Folio") await button("Next theme").click();
    await expect(themes).toHaveText(title);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(280);
    await page.screenshot({ path: out(title.toLowerCase()) });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.keyboard.press("1");
  await expect(themes).toHaveText("Essay");
  expect((await themes.boundingBox())!.y).toBe(initialY);
  const edges = async (start: boolean) => {
    const t = await (start ? pick : type).boundingBox();
    const box = await page.locator(".study-menu").boundingBox();
    expect(
      Math.abs(
        t!.x + (start ? 0 : t!.width) - box!.x - (start ? 0 : box!.width),
      ),
    ).toBeLessThan(1);
    return box!.y;
  };
  await pick.click();
  await page.waitForTimeout(300);
  const top = await edges(true);
  expect(Math.abs(top - popup.y)).toBeLessThan(1);
  const list = page.locator(".study-list button");
  const count = await list.count();
  for (let i = 0; i < count; i++) {
    if (i) await pick.click();
    await list.nth(i).click();
    await page.locator(".prose").waitFor();
    const stats = await page.evaluate(() => ({
      notes: document.querySelectorAll(".sidenote").length,
      marks: document.querySelectorAll('sup[id^="fnref:"]').length,
      width: document.documentElement.scrollWidth,
    }));
    console.log(i, stats);
    expect(stats.width).toBe(page.viewportSize()!.width);
    expect(stats.notes).toBe(width < 544 + 416 ? 0 : stats.marks);
  }
  await pick.click();
  await list.first().click();
  const link = page.locator(".prose sup a").first();
  await link.evaluate((n) => n.scrollIntoView({ block: "center" }));
  await page.keyboard.press("2");
  await page.waitForTimeout(400);
  await expect(link).toBeInViewport();
  // A downward jump to a footnote can hide the bar. Scroll back to reach it.
  await page.evaluate(() => scrollBy(0, -32));
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "1");
  await type.click();
  await page.waitForTimeout(320);
  expect(Math.abs((await edges(false)) - top)).toBeLessThan(1);
  await button("Typeface").click();
  await page.waitForTimeout(300);
  await page.screenshot({
    path: resolve("arctic-study.local/faces-" + width + ".png"),
  });
  await button("Iowan Old Style").click();
  await page.waitForTimeout(300);
  if (width < 608 + 416) {
    await page.screenshot({
      path: resolve("arctic-study.local/menu-" + width + ".png"),
    });
    await page.keyboard.press("Escape");
    await link.click();
    await expect(page.locator("#footnotes")).toBeInViewport();
    await page.waitForTimeout(850);
  }
}
