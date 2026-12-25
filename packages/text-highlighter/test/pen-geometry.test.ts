import {
  DEFAULT_HAND,
  hashJitter,
  inkGradient,
  seedOf,
  strokeShape,
  type PenHand,
  type StrokeLine,
} from "../src/pen/geometry";
import { describe, expect, it } from "vite-plus/test";

const LINE: StrokeLine = { left: 100, top: 40, width: 300, height: 24 };
const NIBS = ["chisel", "bullet", "fine"] as const;
/** Seeds enough for every hand's play to show. */
const SEEDS = Array.from({ length: 200 }, (_, index) => index * 7919 + 13);

interface Point {
  x: number;
  y: number;
}

/** A `path("…")`'s commands, each with its points. */
function commands(clipPath: string) {
  const body = clipPath.slice('path("'.length, -' Z")'.length);
  return body.split(/ (?=[MLQ] )/).map((part) => {
    const [command, ...numbers] = part.split(" ");
    const points: Point[] = [];
    for (let index = 0; index < numbers.length; index += 2)
      points.push({ x: Number(numbers[index]), y: Number(numbers[index + 1]) });
    return { command, points };
  });
}

/**
 * The outline's four corners, and its first point. The outline is the top
 * edge in curves, then each end as a curve, a line and a curve round its
 * corners, so the last two lines lie on the ends; each corner is the
 * control point of the curve next to it.
 */
function corners(clipPath: string) {
  const list = commands(clipPath);
  const lines = list.flatMap(({ command }, index) =>
    command === "L" ? [index] : [],
  );
  const [end, start] = [lines.at(-2)!, lines.at(-1)!];
  return {
    first: list[0]!.points[0]!,
    endTop: list[end - 1]!.points[0]!,
    endBottom: list[end + 1]!.points[0]!,
    startBottom: list[start - 1]!.points[0]!,
    startTop: list[start + 1]!.points[0]!,
  };
}

describe("a marker's stroke", () => {
  it("is the same for the same line and seed", () => {
    const seed = seedOf("highlight:0");
    expect(strokeShape(LINE, seed)).toEqual(strokeShape(LINE, seed));
    expect(strokeShape(LINE, seed).clipPath).not.toBe(
      strokeShape(LINE, seed + 1).clipPath,
    );
  });

  it("lies in its box, waves and turn included", () => {
    for (const nib of NIBS)
      for (const mark of ["highlight", "underline", "strike"] as const)
        for (const seed of SEEDS.slice(0, 40)) {
          const shape = strokeShape(LINE, seed, nib, mark);
          expect(shape.clipPath).toMatch(/^path\("M .* Z"\)$/);
          for (const { points } of commands(shape.clipPath))
            for (const { x, y } of points) {
              // The path's numbers are rounded to 0.01 px.
              expect(x).toBeGreaterThanOrEqual(-0.01);
              expect(x).toBeLessThanOrEqual(shape.width + 0.01);
              expect(y).toBeGreaterThanOrEqual(-0.01);
              expect(y).toBeLessThanOrEqual(shape.height + 0.01);
            }
        }
  });

  it("runs about 1.5 px past the words at each end, more or less", () => {
    for (const nib of NIBS) {
      const reach = SEEDS.flatMap((seed) => {
        const shape = strokeShape(LINE, seed, nib);
        return [
          LINE.left - shape.left,
          shape.left + shape.width - (LINE.left + LINE.width),
        ];
      });
      // A hand stops up to 1 px short, or runs up to 4 px past; a
      // chisel's slant takes some of each end, so its ends reach further.
      expect(Math.min(...reach)).toBeGreaterThanOrEqual(-1.01);
      expect(Math.max(...reach)).toBeLessThan(nib === "chisel" ? 7 : 4.1);
      expect(
        reach.reduce((sum, value) => sum + value) / reach.length,
      ).toBeGreaterThan(1);
    }
  });

  it("cuts each end of a chisel's stroke at its own slant, about 12°", () => {
    const leans = SEEDS.map((seed) => {
      const { startTop, startBottom, endTop, endBottom } = corners(
        strokeShape(LINE, seed, "chisel").clipPath,
      );
      // Each end's top leans right of its bottom.
      return [startTop.x - startBottom.x, endTop.x - endBottom.x] as const;
    });
    // 12° ± 4° over a stroke about 30 px high.
    for (const [start, end] of leans) {
      for (const lean of [start, end]) {
        expect(lean).toBeGreaterThan(1.8);
        expect(lean).toBeLessThan(5.2);
      }
    }
    expect(leans.some(([start, end]) => Math.abs(start - end) > 1)).toBe(true);
  });

  it("leaves a bullet's and a fine nib's ends upright", () => {
    for (const nib of ["bullet", "fine"] as const)
      for (const seed of SEEDS) {
        const { startTop, startBottom, endTop, endBottom } = corners(
          strokeShape(LINE, seed, nib).clipPath,
        );
        // Only the stroke's turn moves them, by a fraction of a pixel.
        expect(Math.abs(startTop.x - startBottom.x)).toBeLessThan(0.2);
        expect(Math.abs(endTop.x - endBottom.x)).toBeLessThan(0.2);
      }
  });

  it("rounds a bullet's ends fully, and a fine nib's barely", () => {
    // The first point is the top edge's start: the corner's radius along.
    const radius = (nib: "bullet" | "fine", seed: number) => {
      const { first, startTop } = corners(
        strokeShape(LINE, seed, nib).clipPath,
      );
      return first.x - startTop.x;
    };
    for (const seed of SEEDS) {
      // Half the stroke's height: the line's, 2.2 px above and below, and
      // the hand's pressure.
      expect(radius("bullet", seed)).toBeCloseTo((LINE.height + 4.4) / 2, 0);
      expect(radius("fine", seed)).toBeLessThanOrEqual(3.01);
    }
  });

  it("turns a fraction of a degree, one way or the other", () => {
    const angles = SEEDS.map((seed) => {
      const { startTop, startBottom, endTop, endBottom } = corners(
        strokeShape(LINE, seed).clipPath,
      );
      // The stroke's middle, from the middle of one end to the other's.
      const dx = (endTop.x + endBottom.x - startTop.x - startBottom.x) / 2;
      const dy = (endTop.y + endBottom.y - startTop.y - startBottom.y) / 2;
      return (Math.atan2(dy, dx) * 180) / Math.PI;
    });
    for (const angle of angles) expect(Math.abs(angle)).toBeLessThan(0.31);
    expect(Math.min(...angles)).toBeLessThan(-0.1);
    expect(Math.max(...angles)).toBeGreaterThan(0.1);
  });

  it("covers the words with 2 px or more above and below, about their middle", () => {
    const heights = new Set<number>();
    for (const seed of SEEDS) {
      const shape = strokeShape(LINE, seed);
      heights.add(Math.round(shape.height * 10));
      expect(shape.top).toBeLessThanOrEqual(LINE.top - 2);
      expect(shape.top + shape.height).toBeGreaterThanOrEqual(
        LINE.top + LINE.height + 2,
      );
      const middle = shape.top + shape.height / 2 - LINE.top;
      expect(Math.abs(middle / LINE.height - 0.5)).toBeLessThan(0.05);
    }
    // The hand presses harder or lighter from line to line.
    expect(heights.size).toBeGreaterThan(10);
  });

  it("underlines in a narrow band on the foot of the words", () => {
    for (const seed of SEEDS) {
      const shape = strokeShape(LINE, seed, "chisel", "underline");
      // A core an eighth of the line, wet ink either side, and the waves.
      expect(shape.height).toBeLessThan(LINE.height / 2);
      const middle = shape.top + shape.height / 2 - LINE.top;
      expect(middle / LINE.height).toBeGreaterThan(0.9);
      expect(shape.top + shape.height).toBeGreaterThan(LINE.top + LINE.height);
      expect(shape.top + shape.height).toBeLessThan(LINE.top + LINE.height + 4);
    }
  });

  it("draws a run of half a pixel as a short stroke, all of it numbers", () => {
    const sliver: StrokeLine = { ...LINE, width: 0.5 };
    for (const nib of NIBS)
      for (const mark of ["highlight", "underline", "strike"] as const)
        for (const seed of SEEDS.slice(0, 40)) {
          const shape = strokeShape(sliver, seed, nib, mark);
          expect(shape.clipPath).not.toContain("NaN");
          for (const value of [
            shape.left,
            shape.top,
            shape.width,
            shape.height,
          ])
            expect(Number.isFinite(value)).toBe(true);
          expect(shape.width).toBeGreaterThan(0);
          expect(shape.width).toBeLessThan(20);
        }
  });

  it("strikes through the middle of the words", () => {
    for (const seed of SEEDS) {
      const shape = strokeShape(LINE, seed, "fine", "strike");
      expect(shape.height).toBeLessThan(LINE.height / 2);
      const middle = shape.top + shape.height / 2 - LINE.top;
      expect(middle / LINE.height).toBeGreaterThan(0.5);
      expect(middle / LINE.height).toBeLessThan(0.65);
    }
  });

  it("pools its ink at the ends, the fullest stop opaque", () => {
    const gradient = inkGradient(strokeShape(LINE, 7).pool, "red");
    expect(gradient).toMatch(/^linear-gradient\(86deg, /);
    expect(gradient).toContain("color-mix(in srgb, red 100%, transparent) 2px");
    expect(gradient).toContain(
      "color-mix(in srgb, red 92%, transparent) min(10px, 40%)",
    );
  });
});

describe("a hand", () => {
  const MARKS = ["highlight", "underline", "strike"] as const;
  /** Every nib's and mark's strokes over 40 seeds, as one number. */
  const fingerprint = (hand?: PenHand) =>
    seedOf(
      JSON.stringify(
        NIBS.flatMap((nib) =>
          MARKS.flatMap((mark) =>
            SEEDS.slice(0, 40).map((seed) =>
              strokeShape(LINE, seed, nib, mark, hand),
            ),
          ),
        ),
      ),
    );

  it("is Reader's own when none is given, and draws as the pen always has", () => {
    // The strokes of the pen before its hand could be given, measured on
    // its last commit with these lines, seeds, nibs and marks, in Node:
    // the last bits of Math.sin, and so the seeds' jitter, differ between
    // JavaScript engines.
    expect(fingerprint()).toBe(1876758633);
    expect(fingerprint({ ...DEFAULT_HAND })).toBe(1876758633);
  });

  it("changes the strokes with each of its values", () => {
    const steady = fingerprint();
    for (const name of Object.keys(DEFAULT_HAND) as (keyof PenHand)[])
      expect(
        fingerprint({ ...DEFAULT_HAND, [name]: DEFAULT_HAND[name] * 2 + 1 }),
        name,
      ).not.toBe(steady);
  });

  it("draws to its values: a steady hand stays on the line and cuts no play", () => {
    const steady: PenHand = {
      edgeWave: 0,
      overshoot: 6,
      overshootJitter: 0,
      chiselAngle: 30,
      chiselJitter: 0,
      tilt: 0,
      pressure: 0,
      verticalPad: 5,
    };
    for (const seed of SEEDS.slice(0, 40)) {
      const shape = strokeShape(LINE, seed, "bullet", "highlight", steady);
      // No play: 6 px past each end, 5 px above and below, and level.
      expect(LINE.left - shape.left).toBeCloseTo(6, 1);
      expect(shape.height).toBeCloseTo(LINE.height + 10, 0);
      const chisel = corners(
        strokeShape(LINE, seed, "chisel", "highlight", steady).clipPath,
      );
      // 30° over a stroke 34 px high, the same at both ends.
      const start = chisel.startTop.x - chisel.startBottom.x;
      const end = chisel.endTop.x - chisel.endBottom.x;
      expect(start).toBeCloseTo((30 / 90) * 34 * 0.9, 0);
      expect(end).toBeCloseTo(start, 1);
    }
  });
});

describe("seeds", () => {
  it("jitter between -1 and 1", () => {
    for (let seed = 0; seed < 500; seed++) {
      const value = hashJitter(seed);
      expect(value).toBeGreaterThanOrEqual(-1);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it("come from text, the same each time", () => {
    expect(seedOf("abc")).toBe(seedOf("abc"));
    expect(seedOf("abc")).not.toBe(seedOf("abd"));
  });
});
