import { expect, test } from "@playwright/test";
import { article, signUp, phone, addText, paragraphs } from "./phone";

test("compare settings on a saved copy without shifting the page or losing footnotes", async ({
  page,
  context,
}) => {
  await signUp(context);
  const first = article("https://example.com/field", {
    title: "A field guide",
  });
  const second = article("https://example.com/weather", { title: "Weather" });
  await phone(context.request).push([...first.records, ...second.records]);
  const body =
    '<p>Two marks <sup id="fnref:1"><a href="#fn:1">1</a></sup> and <sup id="fnref:2"><a href="#fn:2">2</a></sup>.</p>';
  const notes =
    '<div id="footnotes"><ol><li id="fn:1"><p>A long note beside a short one. <a href="#fnref:1">↩</a></p></li><li id="fn:2">Another note. <a href="#fnref:2">↩</a></li></ol></div>';
  await addText(context.request, first, body + paragraphs(60) + notes);
  await addText(context.request, second, paragraphs(8));
  await page.goto("/library");
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(2);
  await page.setViewportSize({ width: 1040, height: 820 });
  await page.goto("/typography");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Choose article").click();
  await page.getByRole("button", { name: /A field guide/ }).click();
  const theme = page.getByRole("button", { name: /Reading theme,/ });
  await expect(theme).toHaveText("Daily");
  await expect(page.locator(".study-sheet .prose")).toHaveCSS(
    "line-height",
    "25.5px",
  );
  await expect(page.locator(".prose p").first()).toHaveCSS(
    "margin-bottom",
    "21px",
  );
  const surface = page.locator("body");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(surface).toHaveCSS("background-color", "rgb(248, 248, 245)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(surface).toHaveCSS("background-color", "rgb(27, 27, 25)");
  await expect(page.locator(".study-sheet .prose")).toHaveCSS(
    "color",
    "rgb(209, 208, 201)",
  );
  await page.emulateMedia({ colorScheme: "light" });
  await theme.click();
  await expect(page.locator(".theme-menu")).toHaveCSS("opacity", "1");
  const bar = page.locator(".study-bar");
  await page.evaluate(() => scrollTo(0, 240));
  await expect(bar).toHaveAttribute("data-scrolled", "");
  await expect(page.locator(".theme-menu")).toBeInViewport({ ratio: 1 });
  await expect(bar).toHaveCSS("opacity", "1");
  await button("Dark").click();
  expect(await page.evaluate(() => scrollY)).toBe(240);
  await expect(page.locator("body")).toHaveCSS("color-scheme", "dark");
  await button("Dispatch").click();
  await expect(theme).toHaveText("Dispatch");
  await expect(page.locator(".theme-menu")).toHaveCount(0);
  await page.evaluate(() => scrollBy(0, 240));
  await expect(bar).toHaveCSS("opacity", "0");
  await page.keyboard.press("Tab");
  await expect(button("Next theme")).toBeFocused();
  await expect(bar).toHaveCSS("opacity", "1");
  await button("Next theme").blur();
  await expect(bar).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -16));
  await expect(bar).toHaveCSS("opacity", "1");
  await page.evaluate(() => scrollTo(0, 0));
  await button("Next theme").click();
  await expect(theme).toHaveText("Manual");
  await expect(page.locator("#footnotes")).toBeVisible();
  await button("Previous theme").click();
  await theme.click();
  await expect(page.locator(".theme-menu")).toHaveCSS("opacity", "1");
  await button("Light").click();
  await expect(page.locator("body")).toHaveCSS("color-scheme", "light");
  await button("Essay").click();
  const aside = page.locator(".sidenote");
  await expect(aside).toHaveCount(2);
  const end = page.locator("#footnotes");
  await expect(end).toBeHidden();
  const mark = page.locator("sup a").first();
  await mark.click();
  await expect(aside.first()).toHaveAttribute("data-flash", "");
  expect(await page.evaluate(() => scrollY)).toBe(0);
  const rects = await aside.evaluateAll((nodes) =>
    nodes.map((n) => n.getBoundingClientRect().toJSON()),
  );
  expect(rects[0].bottom).toBeLessThanOrEqual(rects[1].top);
  const prose = page.locator(".study-sheet .prose");
  await button("Typography").click();
  const slider = (name: string) =>
    page.getByRole("slider", { name, exact: true });
  await slider("Width").press("End");
  await expect(prose).toHaveCSS("width", "800px");
  await expect(end).toBeVisible();
  await expect(aside).toHaveCount(0);
  await slider("Line height").press("Home");
  await slider("Paragraph").press("End");
  for (let i = 0; i < 3; i++) await button("Smaller text").click();
  await slider("Tracking").press("Home");
  await button("Typeface").click();
  await button("Georgia").click();
  await button("Justify").click();
  await expect(prose).toHaveCSS("text-align", "justify");
  await expect(prose).toHaveCSS("font-family", "Georgia, serif");
  await expect(prose).toHaveCSS("line-height", "18.75px");
  await expect(prose.locator("p").first()).toHaveCSS("margin-bottom", "40px");
  await expect(prose).toHaveCSS("letter-spacing", "-0.45px");
  await page.keyboard.press("Escape");
  await page.keyboard.press("2");
  await expect(aside).toHaveCount(2);
  await page.keyboard.press("1");
  await expect(prose).toHaveCSS("width", "800px");
  await button("Typography").click();
  await button("Reset").click();
  await page.keyboard.press("Escape");
  await expect(prose).toHaveCSS("width", "544px");
  await page.setViewportSize({ width: 390, height: 760 });
  await expect(end).toBeVisible();
  await expect(aside).toHaveCount(0);
  await button("Typography").click();
  await slider("Margins").press("End");
  await expect(prose).toHaveCSS("width", "294px");
  await button("Reset").click();
  await expect(prose).toHaveCSS("width", "346px");
  await page.keyboard.press("Escape");
  await mark.click();
  await expect(end).toBeInViewport();
  await end.locator("a").first().click();
  await expect(mark).toBeInViewport();
  await button("Choose article").click();
  await page.getByRole("button", { name: /Weather/ }).click();
  await expect(prose).toContainText("Paragraph 8.");
  await expect(end).toHaveCount(0);
  // The first three-preset build saved styles without a margin setting.
  await page.evaluate(() => {
    const key = "arctic:typography:v1";
    const saved = JSON.parse(localStorage.getItem(key)!);
    delete saved.styles.Essay.gutter;
    saved.styles.Essay.size = 23;
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await expect(theme).toHaveText("Essay");
  await expect(page.locator("body")).toHaveCSS("color-scheme", "light");
  await expect(prose).toHaveCSS("font-size", "23px");
  await expect(prose).toHaveCSS("width", "346px");
  await page.keyboard.press("4");
  await expect(theme).toHaveText("Folio");
  await expect(page.locator(".prose")).toHaveCSS("font-size", "21px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.keyboard.press("g");
  await page.keyboard.press("4");
  await expect(page).toHaveURL(/\/history$/);
});

test("upgrade the previous default once and keep custom type settings", async ({
  page,
  context,
}) => {
  await signUp(context);
  const story = article("https://example.com/default", {
    title: "An ordinary article",
  });
  await phone(context.request).push(story.records);
  await addText(context.request, story, paragraphs(8));
  await page.goto("/library");
  await expect(page.locator(".shelf-main [data-copy]")).toHaveCount(1);
  await page.goto("/typography");
  const theme = page.getByRole("button", { name: /Reading theme,/ });
  await expect(theme).toHaveText("Daily");
  const startWithFolio = async (size: number, sansSize: number) => {
    await page.evaluate(
      ({ size, sansSize }) => {
        const key = "arctic:typography:v1";
        const saved = JSON.parse(localStorage.getItem(key)!);
        saved.name = "Folio";
        saved.mode = "Dark";
        saved.styles.Folio.size = size;
        saved.styles.Sans = {
          face: "Geist",
          size: sansSize,
          width: 648,
          gutter: 18,
          leading: 1.58,
          gap: 19,
          tracking: -0.012,
          justify: false,
        };
        delete saved.styles.Daily;
        localStorage.setItem(key, JSON.stringify(saved));
      },
      { size, sansSize },
    );
    await page.reload();
  };
  await startWithFolio(21, 17);
  await expect(theme).toHaveText("Daily");
  await expect(page.locator(".prose")).toHaveCSS("width", "608px");
  await expect(page.locator(".prose")).toHaveCSS("line-height", "25.5px");
  await expect(page.locator("body")).toHaveCSS("color-scheme", "dark");
  await page.keyboard.press("4");
  await expect(theme).toHaveText("Folio");
  await page.reload();
  await expect(theme).toHaveText("Folio");
  await startWithFolio(23, 19);
  await expect(theme).toHaveText("Folio");
  await expect(page.locator(".prose")).toHaveCSS("font-size", "23px");
  await page.keyboard.press("3");
  await expect(theme).toHaveText("Daily");
  await expect(page.locator(".prose")).toHaveCSS("font-size", "19px");
});
