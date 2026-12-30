import { expect, it } from "vite-plus/test";
import { spring, resist } from "../src/design/spring";
import { released } from "../src/design/panelMotion";

it("hands off the presentation and velocity when a drag interrupts a spring", () => {
  for (const from of [0, 0.07, 0.52, 1])
    for (const velocity of [-0.007, 0, 0.001, 0.008]) {
      const first = spring(from, 0, velocity, 360);
      expect(first.position(0)).toBeCloseTo(from, 6);
      expect(first.velocity(0)).toBeCloseTo(velocity, 7);
      const second = spring(first.position(80), 1, first.velocity(80), 290);
      expect(second.position(0)).toBeCloseTo(first.position(80), 7);
      expect(second.velocity(0)).toBeCloseTo(first.velocity(80), 7);
      expect(second.points.at(-1)).toEqual(1);
      expect(Math.abs(second.velocity(290))).toBeLessThan(0.0001);
    }
  expect(released(92, 0.9, 390)).toBe(true);
  expect(released(92, 0, 390)).toBe(false);
  expect(released(20, 2, 390)).toBe(false);
  expect(released(160, -0.7, 390)).toBe(false);
  expect(resist(1000, 28)).toBeLessThan(28);
  expect(resist(-160, 28)).toBeCloseTo(-resist(160, 28));
});
