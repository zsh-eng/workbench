import type { Page } from "@playwright/test";
import { expect, test } from "./helpers/fixtures";
import {
  LONGEST_DAY_SHAPES,
  seedLongestDay,
  type LongestDayShape,
} from "./kit/longest-day";

// Sessions → the chart's "Your longest day" note: the hand points at the
// longest bar from beside it, or from above where bars as tall stand on
// both sides, and neither the hand nor the words cover a bar or leave the
// chart. The hand is measured as drawn: points along its paths on screen.

const SIZES = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 800 } },
];
const PERIODS = [
  { name: "Week", days: 7 },
  { name: "Month", days: 30 },
];
/** Shapes with no room beside the longest bar. */
const ABOVE = new Set<LongestDayShape>([
  "both-sides",
  "first-blocked",
  "last-blocked",
]);

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

async function openPeriod(page: Page, period: string) {
  await page.goto("/reading-sessions");
  await page
    .getByRole("group", { name: "Period" })
    .getByRole("button", { name: period })
    .click();
  await page.evaluate(() => document.fonts.ready);
}

/** The chart, its bars, and the note's words and ink, in page pixels. */
function measureChart(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const chart = document.querySelector(
      '[aria-label="Reading time by period"]',
    )!;
    const bars = Array.from(chart.querySelectorAll('[role="img"]'), (bar) => ({
      ...box(bar),
      longest: bar.getAttribute("aria-label")!.endsWith(", your longest day"),
    }));
    const hand = chart.querySelector("[data-longest-day-note] svg");
    if (!hand) return { chart: box(chart), bars, note: null };
    const words = hand.nextElementSibling as HTMLElement;
    const stroke = Number(
      hand.querySelector("g")!.getAttribute("stroke-width"),
    );
    const ink: { x: number; y: number; radius: number }[] = [];
    for (const path of hand.querySelectorAll("path")) {
      const matrix = path.getScreenCTM()!;
      const radius = (stroke / 2) * Math.hypot(matrix.a, matrix.b);
      const length = path.getTotalLength();
      for (let step = 0; step <= 300; step++) {
        const point = path
          .getPointAtLength((length * step) / 300)
          .matrixTransform(matrix);
        ink.push({ x: point.x, y: point.y, radius });
      }
    }
    const transform = getComputedStyle(hand).transform;
    const turn = new DOMMatrix(transform === "none" ? undefined : transform);
    return {
      chart: box(chart),
      bars,
      note: {
        words: box(words),
        text: words.innerText.replace(/\s+/g, " "),
        ink,
        /** How far the finger points below the horizontal, in degrees. */
        angle: (Math.atan2(turn.b, Math.abs(turn.a)) * 180) / Math.PI,
      },
    };
  });
}

function intersects(a: Box, b: Box) {
  const slack = 0.5;
  return (
    a.left < b.right - slack &&
    a.right > b.left + slack &&
    a.top < b.bottom - slack &&
    a.bottom > b.top + slack
  );
}

function inside(inner: Box, outer: Box) {
  const slack = 0.5;
  return (
    inner.left >= outer.left - slack &&
    inner.right <= outer.right + slack &&
    inner.top >= outer.top - slack &&
    inner.bottom <= outer.bottom + slack
  );
}

for (const size of SIZES)
  test.describe(`on a ${size.name}`, () => {
    test.use({ viewport: size.viewport });

    for (const period of PERIODS)
      for (const shape of LONGEST_DAY_SHAPES)
        test(`${period.name}, ${shape}: the hand points at the longest day and covers no bar`, async ({
          page,
        }) => {
          await page.goto("/");
          await seedLongestDay(page, shape, period.days);
          await openPeriod(page, period.name);
          await expect(
            page.locator("[data-longest-day-note] svg"),
          ).toBeVisible();

          const { chart, bars, note } = await measureChart(page);
          expect(note).not.toBeNull();
          const { words, text, ink, angle } = note!;
          expect(text).toBe("Your longest day");
          const longest = bars.find((bar) => bar.longest)!;
          expect(longest).toBeDefined();

          const inkBox = {
            left: Math.min(...ink.map((point) => point.x - point.radius)),
            right: Math.max(...ink.map((point) => point.x + point.radius)),
            top: Math.min(...ink.map((point) => point.y - point.radius)),
            bottom: Math.max(...ink.map((point) => point.y + point.radius)),
          };
          expect(inside(inkBox, chart), "the hand stays in the chart").toBe(
            true,
          );
          expect(inside(words, chart), "the words stay in the chart").toBe(
            true,
          );
          for (const bar of bars) {
            expect(intersects(inkBox, bar), "the hand covers a bar").toBe(
              false,
            );
            expect(intersects(words, bar), "the words cover a bar").toBe(false);
          }

          // The fingertip is the ink nearest the longest bar.
          const tip = ink
            .map((point) => {
              const dx = Math.max(
                longest.left - point.x,
                0,
                point.x - longest.right,
              );
              const dy = Math.max(
                longest.top - point.y,
                0,
                point.y - longest.bottom,
              );
              return { ...point, gap: Math.hypot(dx, dy) - point.radius };
            })
            .reduce((nearest, point) =>
              point.gap < nearest.gap ? point : nearest,
            );
          expect(tip.gap).toBeGreaterThanOrEqual(2);
          expect(tip.gap).toBeLessThanOrEqual(6);
          if (ABOVE.has(shape)) {
            // Above the bar's top, turned to point down at it.
            expect(tip.y).toBeLessThan(longest.top);
            expect(tip.x).toBeGreaterThanOrEqual(longest.left);
            expect(tip.x).toBeLessThanOrEqual(longest.right);
            expect(angle).toBeGreaterThanOrEqual(35);
            expect(angle).toBeLessThanOrEqual(45);
          } else {
            // Beside the bar, level with a point a little below its top.
            expect(tip.x < longest.left || tip.x > longest.right).toBe(true);
            expect(tip.y).toBeGreaterThanOrEqual(longest.top + 3);
            expect(tip.y).toBeLessThanOrEqual(longest.top + 9);
            expect(angle).toBeCloseTo(0);
          }
          if (shape === "first") expect(tip.x).toBeGreaterThan(longest.right);
          if (shape === "last") expect(tip.x).toBeLessThan(longest.left);
        });
  });

test("Year and All are months, so no bar is named the longest day", async ({
  page,
}) => {
  await page.goto("/");
  await seedLongestDay(page, "alone", 30);
  for (const period of ["Year", "All"]) {
    await openPeriod(page, period);
    const bars = page
      .locator('[aria-label="Reading time by period"]')
      .getByRole("img", { name: /^[A-Z][a-z]+ \d{4}: / });
    await expect(bars.first()).toBeVisible();
    await expect(page.getByRole("img", { name: /longest day/ })).toHaveCount(0);
    await expect(page.locator("[data-longest-day-note]")).toHaveCount(0);
  }
});
