import { expect, test } from "@playwright/test";
import { addText, article, paragraphs, phone, signUp, TITLE } from "./phone";

test("theme, reading type and layout stay with this browser", async ({
  page,
  context,
}) => {
  await signUp(context);
  const floe = article("https://example.com/floe", { title: "A floe at dawn" });
  await phone(context.request).push(floe.records);
  await addText(context.request, floe, paragraphs(12));

  // Layout shows in a window narrower than the wide list, which has one.
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Dark" }).check({ force: true });
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("radio", { name: "Flexoki" }).check({ force: true });
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: /^Typography/ }).click();
  await page.getByRole("radio", { name: "Book" }).check({ force: true });
  await page.getByRole("button", { name: "Larger text" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: /^Layout/ }).click();
  await page.getByRole("radio", { name: "List" }).check({ force: true });

  // public/appearance.js sets the theme before the app runs.
  await page.goto("/library");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "flexoki");
  await expect(root).toHaveAttribute("data-mode", "dark");
  await expect(page.locator(".grid")).toHaveAttribute("data-layout", "list");

  await page.locator(TITLE, { hasText: "A floe at dawn" }).click();
  const prose = page.locator(".prose");
  await expect(prose).toHaveCSS("font-size", "19px");
  await expect(prose).toHaveCSS("font-family", /Iowan Old Style/);
  // The reader's own shortcut makes the text larger again.
  await page.keyboard.press("=");
  await expect(prose).toHaveCSS("font-size", "20px");
});

test("a phone can keep reading controls visible and change the preview without leaving settings", async ({
  page,
  context,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(context);
  const articleA = article("https://example.com/notes", {
    title: "Notes by the river",
  });
  await phone(context.request).push(articleA.records);
  await addText(context.request, articleA, paragraphs(90));
  await page.goto("/settings");
  const toggle = page.getByRole("switch", {
    name: "Hide bars on scroll",
  });
  await expect(toggle).toBeChecked();
  await expect(page.locator(".offline-status")).toContainText("1 of 1");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: info.outputPath("settings-phone.png"),
    fullPage: true,
  });
  for (const width of [320, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width === 1280)
      await page.screenshot({
        path: info.outputPath("settings-desktop.png"),
        fullPage: true,
      });
  }
  await page.getByText("Dark", { exact: true }).click();
  await page.getByRole("button", { name: /^Typography/ }).click();
  await page.locator(".fonts label").filter({ hasText: "Book" }).click();
  await expect(page.locator(".reading-sample")).toHaveCSS(
    "font-family",
    /Iowan Old Style/,
  );
  const sample = page.locator(".reading-sample p").first();
  const normal = await sample.boundingBox();
  await page.getByText("Narrow", { exact: true }).click();
  expect((await sample.boundingBox())!.width).toBeLessThan(normal!.width);
  await page.getByText("Wide", { exact: true }).click();
  expect((await sample.boundingBox())!.width).toBeGreaterThan(normal!.width);
  await page.screenshot({ path: info.outputPath("settings-type.png") });
  await page.getByRole("button", { name: "Done" }).click();
  await toggle.click();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.locator(TITLE, { hasText: "Notes by the river" }).click();
  await page.locator(".prose").waitFor();
  await page.evaluate(() => scrollBy(0, 680));
  const dock = page.getByRole("toolbar", { name: "Article" });
  await expect(page.locator(".dock")).toHaveAttribute("data-scrolled", "");
  await expect(dock).toHaveCSS("opacity", "1");
});
