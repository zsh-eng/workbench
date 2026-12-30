import { expect, test, type Page } from "@playwright/test";
import { samplePDF } from "./sample";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function open(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles(file);
  await page.locator(".paper-link").click();
  await page.locator(".sheet canvas, .prose h1").first().waitFor();
  await button(page, "Page navigator").click();
}

const pdf = { name: "Study.pdf", mimeType: "application/pdf", buffer: samplePDF(80) };

test("the outline reveals PDF destinations and uses the shared section picker", async ({
  page,
}) => {
  await open(page, pdf);
  await button(page, "Outline").click();
  const target = button(page, "Results and evaluation");
  await target.click();
  await expect(target).toHaveAttribute("aria-current", "location");
  await expect(page.locator(".sheet[data-page='8'] canvas").first()).toBeVisible();
  await expect(page.locator(".navigator input")).toHaveCount(0);
  await button(page, "Find a section or page").click();
  await page.getByRole("combobox", { name: "Find a section" }).fill("27");
  await page.keyboard.press("Enter");
  await expect(page.locator(".sheet[data-page='27'] canvas").first()).toBeVisible();
  await expect(target).not.toHaveAttribute("aria-current", "location");
  await button(page, "Pages").click();
  await expect(button(page, "Go to page 27")).toHaveAttribute("aria-current", "page");
});

const article = {
  name: "An experiment.md",
  mimeType: "text/markdown",
  buffer: Buffer.from(
    [
      "# An experiment",
      "First paragraph.",
      "## 1 Context",
      ...Array.from({ length: 28 }, () => "Some notes about the introduction."),
      "## 2 Results",
      ...Array.from({ length: 30 }, () => "Some notes about the experiment."),
      "### 2.1 Limits",
      "One detail.",
      "## 3 Discussion",
      "A short conclusion.",
    ].join("\n\n"),
  ),
};

test("the current heading follows reading while arrow keys explore without jumping", async ({
  page,
}) => {
  await open(page, article);
  const list = page.getByRole("navigation", { name: "Sections" });
  const rows = list.getByRole("button");
  await expect(rows).toHaveCount(5);
  const scroll = page.locator(".article-scroll");
  await scroll.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(rows.last()).toHaveAttribute("aria-current", "location");
  const results = list.getByRole("button", { name: "2 Results" });
  await page
    .locator(".prose h2")
    .nth(1)
    .evaluate((heading) => heading.scrollIntoView());
  await expect(results).toHaveAttribute("aria-current", "location");
  await results.focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(3)).toBeFocused();
  await expect(list.locator("[tabindex='0']")).toHaveCount(1);
  await expect(rows.nth(3)).toHaveAttribute("tabindex", "0");
  await expect(results).toHaveAttribute("aria-current", "location");
  await page.keyboard.press("End");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Enter");
  // The last two headings share the same clamped scroll destination.
  await expect(rows.last()).toHaveAttribute("aria-current", "location");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(rows.nth(3)).toHaveAttribute("aria-current", "location");
  await scroll.evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(rows.first()).toHaveAttribute("aria-current", "location");
  await expect(list.locator("[aria-current]")).toHaveCount(1);
});

test("the phone navigator closes on a pick and keeps its own dismiss action", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, article);
  await button(page, "Close navigator").click();
  await expect(page.locator(".navigator")).toBeHidden();
  await button(page, "Page navigator").click();
  await button(page, "Find a section").click();
  const picker = page.getByRole("combobox", { name: "Find a section" });
  await picker.fill("Context");
  await expect(page.locator(".navigator")).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.locator(".prose h2").first()).toBeInViewport();
  await button(page, "Page navigator").click();
  await button(page, "2 Results").click();
  await expect(page.locator(".navigator")).toBeHidden();
  await expect(page.locator(".prose h2").nth(1)).toBeInViewport();
});
