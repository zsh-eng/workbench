import { expect, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

// Check the generated offline file with a checkpoint and three sample queue items.
export default async function ({ page }: { page: Page }) {
  const width = page.viewportSize()!.width;
  const mobile = width < 810;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const shot = async (name: string) => {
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
  const resume = page.locator(".shelf-resume").first();
  await resume.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot("library");
  const title = await resume.locator("strong").innerText();
  const sample = (await resume.locator(".shelf-excerpt").innerText()).slice(
    0,
    55,
  );
  // Keep an older tab open. Reordering there must not rewind this article.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.locator(".shelf-study").waitFor();
  await page.bringToFront();
  await resume.click();
  await expect(page.locator(".study-sheet h1")).toHaveText(title);
  await expect(
    page.locator(".prose p").filter({ hasText: sample }).first(),
  ).toBeInViewport();
  await page.waitForTimeout(320);
  await shot("resumed");
  await page.evaluate(() => {
    scrollBy(0, 690);
    return new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
  });
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -40));
  const y = await page.evaluate(() => scrollY);
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "1");
  await button("Back to library").click();
  await expect(resume).toContainText(title);
  await other.bringToFront();
  const add = other.locator(".shelf-row [aria-pressed=false]").first();
  const article = await add.getAttribute("aria-label");
  await add.click();
  await other
    .getByRole("button", {
      name: article!.replace("Add to", "Remove from"),
      exact: true,
    })
    .click();
  await other.close();
  await page.bringToFront();
  await page.reload();
  await resume.click();
  await page.locator(".prose").waitFor();
  const samePlace = async () => {
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
  };
  await samePlace();
  // Direct reload also restores the article with the bundled fonts.
  await page.reload();
  await page.locator(".prose").waitFor();
  await samePlace();
  await page.goBack();
  await resume.waitFor();
  if (mobile) await button("Queue 3").click();
  const list = page.locator(".shelf-queue li strong");
  await expect(list).toHaveCount(3);
  await shot("queue");
  const first = await list.first().innerText();
  if (mobile) await button("Reorder " + first).click();
  await button("Move down " + first).click();
  await expect(list.nth(1)).toHaveText(first);
  await button("Remove " + first).click();
  await expect(list).toHaveCount(2);
  if (mobile) await button("Library").click();
  await page.locator(".shelf-row [aria-pressed=false]").first().click();
  await page.reload();
  if (mobile) await button("Queue 3").click();
  await expect(list).toHaveCount(3);
  await button("Start queue").click();
  await page.locator(".shelf-next").click();
  await page.locator(".prose").waitFor();
  await button("Back to library").click();
  await expect(list).toHaveCount(2);
}
