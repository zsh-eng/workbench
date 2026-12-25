import { expect, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export default async function ({ page }: { page: Page }) {
  const width = page.viewportSize()!.width;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const shot = async (name: string) => {
    await page.waitForTimeout(280);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: resolve("arctic-study.local/" + name + "-" + width + ".png"),
    });
  };
  await page.goto(
    pathToFileURL(resolve("arctic-study.local/library.html")).href,
  );
  const search = page.getByRole("searchbox");
  await search.click();
  await button("Engineering").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot("topics");
  await button("Engineering").click();
  await button("Building with AI").click();
  await shot("filtered");
  const rows = page.locator(".shelf-row");
  await expect(rows).toHaveCount(3);
  await rows.first().locator(".shelf-link").click();
  await page.locator(".prose").waitFor();
  const menu = page.locator(".decision-menu");
  const bar = page.locator(".study-bar");
  await page.evaluate(() =>
    scrollTo(0, document.documentElement.scrollHeight * 0.4),
  );
  await expect(bar).toHaveCSS("opacity", "0");
  const point = await page.locator(".prose").evaluate((el) => {
    for (const p of el.querySelectorAll("p")) {
      const box = p.getBoundingClientRect();
      const x = box.left + 2;
      const y = Math.max(box.top + 2, 100);
      if (
        y < box.bottom &&
        y < innerHeight - 90 &&
        document.elementFromPoint(x, y) === p
      )
        return { x, y };
    }
    throw Error("No visible paragraph");
  });
  if (width < 810) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect(bar).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await menu.getByRole("button", { name: "Favourite", exact: true }).click();
  await shot("choices");
  await expect(button("Archive")).toBeVisible();
  await expect(button("Didn’t finish")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await shot("finish");
  await page
    .locator(".reading-choices")
    .getByRole("button", { name: "Finish" })
    .click();
  await expect(button("Undo")).toBeVisible();
  await shot("recorded");
  await button("Done").click();
  await button("View, Inbox").click();
  await shot("views");
  await expect(page.locator(".shelf-feedback")).toBeHidden();
  await button("Favourites").click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Finished");
  await page.reload();
  await button("View, Inbox").click();
  await button("Favourites").click();
  await expect(rows.first()).toContainText("Finished");
}
