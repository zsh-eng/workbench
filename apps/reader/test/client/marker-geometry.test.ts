import {
  hashJitter,
  inkGradient,
  seedOf,
  strokeShape,
  type StrokeLine,
} from "@/features/reader/marker/marker-geometry";
import { describe, expect, it } from "vitest";

const LINE: StrokeLine = { left: 100, top: 40, width: 300, height: 24 };

/** The x and y of every point in a `path("…")`. */
function points(clipPath: string): [number, number][] {
  const numbers = clipPath.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return numbers.flatMap((value, index) =>
    index % 2 === 0 ? [[value, numbers[index + 1]] as [number, number]] : [],
  );
}

describe("a marker's stroke", () => {
  it("is the same for the same line and seed", () => {
    const seed = seedOf("highlight:0");
    expect(strokeShape(LINE, seed)).toEqual(strokeShape(LINE, seed));
    expect(strokeShape(LINE, seed).clipPath).not.toBe(
      strokeShape(LINE, seed + 1).clipPath,
    );
  });

  it("runs a little past the words at both ends, within its box", () => {
    for (const nib of ["chisel", "bullet", "fine"] as const) {
      const shape = strokeShape(LINE, 7, nib);
      expect(shape.left).toBeLessThan(LINE.left);
      expect(shape.left + shape.width).toBeGreaterThan(LINE.left + LINE.width);
      expect(shape.width - LINE.width).toBeLessThan(16);
      expect(shape.top).toBeLessThan(LINE.top);
      expect(shape.clipPath).toMatch(/^path\("M .* Z"\)$/);
      for (const [x, y] of points(shape.clipPath)) {
        expect(x).toBeGreaterThanOrEqual(-1);
        expect(x).toBeLessThanOrEqual(shape.width + 1);
        expect(y).toBeGreaterThanOrEqual(-1);
        expect(y).toBeLessThanOrEqual(shape.height + 1);
      }
    }
  });

  it("slants its ends with a chisel nib, and no other", () => {
    // The outline closes up the start's edge: from the bottom-left corner
    // to the top, leaning right by the slant.
    const lean = (nib: "chisel" | "bullet" | "fine") =>
      Number(
        strokeShape(LINE, 7, nib).clipPath.match(
          /L (\S+) \S+ Q \S+ 0 \S+ 0 Z/,
        )![1],
      );
    // Gently: about 12°, as Highlighters' own page draws it.
    expect(lean("chisel")).toBeGreaterThan(2);
    expect(lean("chisel")).toBeLessThan(5);
    expect(lean("bullet")).toBe(0);
    expect(lean("fine")).toBe(0);
  });

  it("rounds a bullet's ends fully, and a fine nib's barely", () => {
    // The first point is the top edge's start, past the corner's radius.
    const start = (nib: "bullet" | "fine") =>
      points(strokeShape(LINE, 7, nib).clipPath)[0][0];
    expect(start("bullet")).toBeCloseTo((LINE.height + 2) / 2, 1);
    expect(start("fine")).toBeLessThanOrEqual(4);
  });

  it("underlines in a narrow band on the foot of the words", () => {
    const shape = strokeShape(LINE, 7, "chisel", "underline");
    // A core an eighth of the line, and 2 px of wet ink either side.
    expect(shape.height).toBeCloseTo(LINE.height * 0.12 + 4, 5);
    expect(shape.top + shape.height).toBeCloseTo(LINE.top + LINE.height + 2, 5);
  });

  it("strikes through the middle of the words", () => {
    const shape = strokeShape(LINE, 7, "fine", "strike");
    expect(shape.height).toBeCloseTo(LINE.height * 0.12 + 4, 5);
    const middle = shape.top + shape.height / 2 - LINE.top;
    expect(middle / LINE.height).toBeGreaterThan(0.45);
    expect(middle / LINE.height).toBeLessThan(0.7);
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
