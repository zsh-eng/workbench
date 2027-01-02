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

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Dark" }).check({ force: true });
  await page.getByRole("button", { name: /^Typography/ }).click();
  await page.getByRole("button", { name: "Typeface" }).click();
  await page
    .getByRole("button", { name: "Iowan Old Style", exact: true })
    .click();
  await page.getByRole("button", { name: "Larger text" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("switch", { name: "Compact list" }).click();

  await page.goto("/library");
  const root = page.locator(".shelf-study");
  await expect(root).toHaveAttribute("data-colour", "Dark");
  await expect(root).toHaveAttribute("data-compact", "true");

  await page.locator(TITLE, { hasText: "A floe at dawn" }).click();
  const prose = page.locator(".prose");
  await expect(prose).toHaveCSS("font-size", "18px");
  await expect(prose).toHaveCSS("font-family", /Iowan Old Style/);
  // The reader's own shortcut makes the text larger again.
  await page.keyboard.press("=");
  await expect(prose).toHaveCSS("font-size", "19px");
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
  await page.getByRole("button", { name: "Typeface" }).click();
  await page
    .getByRole("button", { name: "Iowan Old Style", exact: true })
    .click();
  await expect(page.locator(".reading-sample")).toHaveCSS(
    "font-family",
    /Iowan Old Style/,
  );
  const sample = page.locator(".reading-sample p").first();
  const normal = await sample.boundingBox();
  await page.getByRole("button", { name: "Larger text" }).click();
  await expect
    .poll(async () => (await sample.boundingBox())!.height)
    .toBeGreaterThan(normal!.height);
  await page.screenshot({ path: info.outputPath("settings-type.png") });
  await page.getByRole("button", { name: "Done" }).click();
  await toggle.click();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await page
    .getByRole("button", { name: "Back to library", exact: true })
    .click();
  await page.locator(TITLE, { hasText: "Notes by the river" }).click();
  await page.locator(".prose").waitFor();
  await page.evaluate(() => scrollBy(0, 680));
  const dock = page.getByRole("navigation", { name: "Reading controls" });
  await expect(page.locator(".study-bar")).toHaveAttribute("data-scrolled", "");
  await expect(dock).toHaveCSS("opacity", "1");
});

for (const width of [320, 1120]) {
  test(`Reading time and Article text use shelf settings at ${width}px`, async ({
    page,
    context,
  }, info) => {
    await signUp(context);
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem(
        "arctic:settings",
        JSON.stringify({ appearance: "light", theme: "arctic" }),
      );
      localStorage.setItem(
        "arctic:typography:v1",
        JSON.stringify({ mode: "Dark", palette: "Pine" }),
      );
    });
    await page.goto("/settings");
    const root = page.locator(".shelf-settings");
    await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
    await expect(
      page.locator('meta[name="theme-color"]').first(),
    ).toHaveAttribute("content", "#14211d");
    for (const [title, path] of [
      ["Reading time", "/reading"],
      ["Article text", "/copies"],
    ] as const) {
      await page.getByRole("link", { name: title }).click();
      await expect(page).toHaveURL(path);
      await expect(root.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page).toHaveTitle(title + " – Arctic");
      await expect(root).toHaveAttribute("data-palette", "Pine");
      await expect(root).toHaveAttribute("data-colour", "Dark");
      await expect(page.locator(".bar, .avatar")).toHaveCount(0);
      if (width < 810)
        await expect(
          page.locator(".shelf-tabs [aria-current]"),
        ).toHaveAccessibleName("Settings");
      if (title === "Reading time") {
        const days = page.locator(".week .day");
        await expect(days).toHaveCount(7);
        await days.first().click();
        await expect(days.first()).toHaveAttribute("aria-pressed", "true");
        await expect(days.last()).toHaveAttribute("aria-pressed", "false");
      } else await expect(page.getByText("Drop HTML files here")).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await page.screenshot({ path: info.outputPath(path.slice(1) + ".png") });
      await page.getByRole("button", { name: "Back to settings" }).click();
      await expect(
        page.getByRole("heading", { name: "Settings", exact: true }),
      ).toBeVisible();
    }
    await page.goto("/copies?receive");
    await expect(
      page.getByText("Open this from the Send to Arctic bookmark."),
    ).toBeVisible();
    await expect(page.locator(".shelf-tabs")).toHaveCount(0);
    await page.goto("/reading");
    await expect(page.locator(".week-total")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL("/");
  });
}
