import { expect, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export default async function ({ page }: { page: Page }) {
  const width = page.viewportSize()!.width;
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const toggle = (name: string) => page.getByRole("switch", { name });
  const shot = async (name: string) => {
    await page.waitForTimeout(250);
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
  const gear = button("Settings");
  await gear.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot("shelf");
  await gear.click();
  await toggle("Compact list").waitFor();
  await shot("preferences");
  if (width >= 810) {
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("radio", { name: "Pine" }).click();
    await button("Folio").click();
    await button("Larger text").click();
    await expect(page.locator(".reading-sample")).toHaveCSS(
      "font-size",
      "22px",
    );
    await shot("pine");
    await button("Iowan").click();
    await page.getByText("Dark", { exact: true }).click();
    const sample = page.locator(".reading-sample");
    await expect
      .poll(() => sample.evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBeLessThan(2);
    await shot("desktop-dark");
    return;
  }
  const xs = async (selector: string, right = false) =>
    page
      .locator(selector)
      .evaluateAll(
        (nodes, end) =>
          nodes.map((n) => n.getBoundingClientRect()[end ? "right" : "left"]),
        right,
      );
  for (const edges of [
    await xs(".preference-nav button, .preference-group"),
    await xs(".pref-icon, .preference-section > h2"),
    await xs(".pref-label"),
    await xs(".preference-switch input", true),
  ]) {
    expect(edges.length).toBeGreaterThan(1);
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1);
  }
  for (const row of await page.locator(".preference-row").all()) {
    const centers = await row.evaluate((el) =>
      Array.from(el.children, (c) => {
        const r = c.getBoundingClientRect();
        return r.y + r.height / 2;
      }),
    );
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
  }
  await button(/^Colours/).click();
  await page.getByRole("radio", { name: "Pine" }).click();
  await shot("pine");
  await button("Done").click();
  await expect(button(/^Colours/)).toBeFocused();
  const second = await page.context().newPage();
  await second.goto(page.url());
  await second.getByRole("switch", { name: "Compact list" }).waitFor();
  await page.bringToFront();
  await button(/^Theme/).click();
  await shot("change-theme");
  await button("Folio").click();
  await expect(page.locator(".edition-preview")).toHaveAttribute(
    "data-edition",
    "Folio",
  );
  await button("Done").click();
  await button(/^Typography/).click();
  await button("Larger text").click();
  await shot("change-type");
  for (const label of await page.locator(".type-adjust > span").all()) {
    expect((await label.boundingBox())!.height).toBeLessThan(24);
  }
  const preview = await page.locator(".sample-edition").boundingBox();
  expect(preview!.y).toBeGreaterThanOrEqual(59);
  await expect(button("Larger text")).toBeInViewport();
  await second.bringToFront();
  await second.getByRole("switch", { name: "Compact list" }).click();
  await second.reload();
  await expect(
    second.getByRole("button", { name: /^Typography/ }),
  ).toContainText("22px");
  await second.close();
  await page.bringToFront();
  await button("Typeface").click();
  await button("Iowan Old Style").click();
  await button("Reset").click();
  await button("Done").click();
  await expect(button(/^Typography/)).toBeFocused();
  await button(/^Theme/).click();
  await page.mouse.click(4, 4);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button(/^Theme/)).toBeFocused();
  await toggle("Hide bars on scroll").click();
  await toggle("Show excerpts").click();
  await expect(toggle("Compact list")).toBeChecked();
  await page.getByText("Dark", { exact: true }).click();
  await button("Back to library").click();
  await expect(page.locator(".shelf-excerpt")).toHaveCount(0);
  await expect(page.locator(".shelf-resume")).not.toHaveCount(0);
  await expect(page.locator("body")).toHaveCSS("color-scheme", "dark");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(20, 33, 29)",
  );
  await shot("compact");
  await gear.click();
  await toggle("Continue reading").click();
  await page.goBack();
  await expect(page.locator(".shelf-resume")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".shelf-study")).toHaveAttribute(
    "data-compact",
    "true",
  );
  await page.locator(".shelf-row .shelf-link").first().click();
  await expect(page.locator(".type-study")).toHaveAttribute(
    "data-edition",
    "Folio",
  );
  await page.locator(".prose").waitFor();
  await page.evaluate(() => scrollBy(0, 500));
  await expect(page.locator(".study-bar")).toHaveAttribute("data-scrolled", "");
  await expect(page.locator(".study-bar")).not.toHaveAttribute(
    "data-hidden",
    "",
  );
  await button("Back to library").click();
  await page.getByRole("searchbox").fill("no-article-matches-test");
  await button("Clear search").click();
  await expect(page.getByRole("searchbox")).toBeFocused();
}
