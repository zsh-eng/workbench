import { expect } from "@playwright/test";
import { button, editor, test } from "./steps";

test("the lightbox takes off and lands at the visible edge below the pane title", async ({
  app,
}) => {
  await app.setViewportSize({ width: 1380, height: 610 });
  const chart = editor(app).getByAltText("Soundings.svg");
  await expect(chart).toBeVisible();
  const edge = await chart.evaluate((img) => {
    const scroller = img.closest(".cm-scroller")!;
    const top = scroller.getBoundingClientRect().top;
    scroller.scrollBy(0, img.getBoundingClientRect().top - top + 55);
    return top;
  });
  expect(edge).toBeGreaterThan(0);
  await expect.poll(async () => (await chart.boundingBox())!.y).toBeLessThan(edge - 50);

  // Pause only the image flight so both endpoints are measurable even on slow CI.
  await app.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches("dialog[data-lightbox] img")) animation.pause();
      return animation;
    };
  });
  const rect = (await chart.boundingBox())!;
  await app.mouse.click(rect.x + rect.width / 2, edge + 45);
  const image = app.locator("dialog[data-lightbox] img");
  for (const returning of [false, true]) {
    if (returning) await button(app, "Close image").click();
    const visibleTop = await image.evaluate((el, reverse) => {
      const flight = el.getAnimations()[0]!;
      const duration = Number(flight.effect!.getTiming().duration);
      flight.currentTime = reverse ? duration - 0.01 : 0;
      const bounds = el.getBoundingClientRect();
      const clip = getComputedStyle(el).clipPath;
      const top = parseFloat(clip.slice("inset(".length)) || 0;
      const start = bounds.top + (clip.includes("%") ? (bounds.height * top) / 100 : top);
      flight.finish();
      return start;
    }, returning);
    expect(Math.abs(visibleTop - edge)).toBeLessThan(1);
    if (!returning) await expect(image).toHaveCSS("clip-path", "none");
  }
  await expect(image).toHaveCount(0);
  expect((await chart.boundingBox())!.y).toBeCloseTo(rect.y);
});
