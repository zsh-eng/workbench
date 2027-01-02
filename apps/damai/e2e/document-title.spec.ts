import { expect } from "@playwright/test";
import { button, test } from "./steps";
import { doc, journal, title } from "./journal-steps";

for (const [font, fontSize] of [
  ["sans", 15],
  ["serif", 18],
] as const) {
  test(`Journal title matches the live H1 with ${font} writing settings`, async ({ page }) => {
    await page.addInitScript(
      ({ font, fontSize }) =>
        localStorage.setItem("damai.ui.sample", JSON.stringify({ settings: { font, fontSize } })),
      { font, fontSize },
    );
    await page.goto("/");
    await journal(page);
    await button(page, "New document").click();
    await title(page).fill("Morning light");
    await title(page).press("Enter");
    await page.keyboard.insertText("# Morning light\n\nFrom the pier.");
    const heading = doc(page).locator(".dm-h1");
    await expect(heading).toBeVisible();
    for (const width of [1330, 880]) {
      await page.setViewportSize({ width, height: 820 });
      const metrics = (node: Element) => {
        const { fontSize, fontWeight, fontFamily, letterSpacing, lineHeight } =
          getComputedStyle(node);
        return {
          fontSize,
          fontWeight,
          fontFamily,
          letterSpacing,
          lineHeight,
          x: node.getBoundingClientRect().x,
        };
      };
      const expected = await heading.evaluate(metrics);
      expect(parseFloat(expected.fontSize)).toBeCloseTo(fontSize * 1.86, 1);
      const actual = await title(page).evaluate(metrics);
      // Flex centering and auto margins can differ by a layout unit.
      expect(Math.abs(actual.x - expected.x)).toBeLessThan(0.5);
      expect(actual).toEqual({ ...expected, x: actual.x });
    }
  });
}
