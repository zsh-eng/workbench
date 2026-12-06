import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPen,
  DEFAULT_HAND,
  linesOf,
  type PenHighlight,
} from "../src/pen";

const box = (left: number, top: number, width: number, height = 20) =>
  ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  }) as DOMRectReadOnly;

const yellow = (id: string, ...rects: DOMRectReadOnly[]): PenHighlight => ({
  id,
  colour: "rgb(250, 220, 90)",
  rects,
});

describe("a highlight's lines", () => {
  it("are one run per line across its boxes, in reading order", () => {
    const lines = linesOf(
      [
        yellow("b", box(10, 60, 50)),
        // Two marks on one line, and a box with nothing in it.
        yellow("a", box(40, 20, 30), box(80, 19, 40, 22), box(5, 40, 0)),
        yellow("a", box(0, 40, 90)),
      ],
      { left: 0, top: 0 },
    );
    expect(
      lines.map(({ key, left, right, top }) => ({ key, left, right, top })),
    ).toEqual([
      { key: "a:0", left: 40, right: 120, top: 19 },
      { key: "a:1", left: 0, right: 90, top: 40 },
      { key: "b:0", left: 10, right: 60, top: 60 },
    ]);
    expect(lines[0]!.band).toBe("rgb(250, 220, 90)");
  });

  it("are in the layer's own px, however it is scaled", () => {
    const [line] = linesOf(
      [yellow("a", box(150, 120, 100))],
      { left: 50, top: 20 },
      2,
    );
    expect(line).toMatchObject({ left: 50, right: 100, top: 50, bottom: 60 });
  });
});

describe("the pen", () => {
  let layer: HTMLElement;
  const animate = vi.fn();
  const style = { nib: "chisel", mark: "highlight" } as const;
  const strokes = () => [
    ...layer.querySelectorAll<HTMLElement>(".text-pen-stroke"),
  ];

  beforeEach(() => {
    layer = document.createElement("div");
    document.body.append(layer);
    Object.defineProperty(layer, "offsetWidth", { value: 600 });
    layer.getBoundingClientRect = () => box(0, 0, 600, 800) as DOMRect;
    animate.mockImplementation(() => ({
      finished: Promise.resolve(),
      cancel() {},
    }));
    HTMLElement.prototype.animate = animate as never;
  });

  afterEach(() => {
    layer.remove();
    animate.mockReset();
  });

  it("draws a stroke per line, and leaves one that has not moved alone", () => {
    const pen = createPen(layer);
    const highlight = yellow("a", box(40, 20, 300), box(0, 44, 120));
    pen.draw([highlight], style);
    const [first, second] = strokes();
    expect(strokes()).toHaveLength(2);
    expect(first!.style.left).not.toBe("");
    const ink = first!.firstElementChild as HTMLElement;
    expect(ink.className).toBe("text-pen-ink");
    expect(ink.style.clipPath).toMatch(/^path\("M /);
    const before = second!.style.cssText;
    pen.draw([yellow("a", box(40, 20, 300), box(0, 44, 160))], style);
    expect(strokes()).toEqual([first, second]);
    expect(second!.style.cssText).not.toBe(before);
    // The page as it opened is shown, not drawn.
    expect(animate).not.toHaveBeenCalled();
  });

  it("draws a new highlight on, line by line, unless the page turned", () => {
    const pen = createPen(layer);
    pen.draw([yellow("a", box(40, 20, 300))], style);
    pen.draw(
      [
        yellow("a", box(40, 20, 300)),
        yellow("b", box(0, 60, 300), box(0, 84, 150)),
      ],
      style,
    );
    expect(animate).toHaveBeenCalledTimes(2);
    const [, first] = animate.mock.calls[0]!;
    const [, second] = animate.mock.calls[1]!;
    expect(first.delay).toBe(0);
    expect(second.delay).toBeCloseTo(first.duration * 0.8);
    pen.draw([yellow("c", box(0, 20, 300))], { ...style, animate: false });
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("lifts a deleted highlight off, last line first, then takes it away", async () => {
    const pen = createPen(layer);
    const kept = yellow("a", box(40, 20, 300));
    pen.draw([kept, yellow("b", box(0, 60, 300), box(0, 84, 150))], style);
    const [, top, bottom] = strokes();
    pen.draw([kept], style);
    expect(animate.mock.instances).toEqual([bottom, top]);
    expect(strokes()).toHaveLength(3);
    await vi.waitFor(() => expect(strokes()).toHaveLength(1));
  });

  it("retraces a highlight it has drawn", () => {
    const pen = createPen(layer);
    pen.draw([yellow("a", box(40, 20, 300), box(0, 44, 100))], style);
    expect(pen.retrace("missing")).toBe(false);
    expect(pen.retrace("a")).toBe(true);
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("draws in the hand it is given, and in Reader's own without one", () => {
    const pen = createPen(layer);
    const highlight = yellow("a", box(40, 20, 300));
    const clip = () =>
      (strokes()[0]!.firstElementChild as HTMLElement).style.clipPath;
    pen.draw([highlight], style);
    const own = clip();
    pen.draw([highlight], { ...style, hand: { ...DEFAULT_HAND } });
    expect(clip()).toBe(own);
    pen.draw([highlight], { ...style, hand: { chiselAngle: 30, tilt: 0 } });
    expect(clip()).not.toBe(own);
    pen.draw([highlight], style);
    expect(clip()).toBe(own);
    // A change of hand restyles the stroke in place; it is not drawn on.
    expect(strokes()).toHaveLength(1);
    expect(animate).not.toHaveBeenCalled();
  });

  it("deepens a highlight's ink, and takes it all away", () => {
    const pen = createPen(layer, { strokeClass: "stroke", inkClass: "ink" });
    pen.draw([{ ...yellow("a", box(0, 0, 100)), deep: true }], style);
    expect(layer.querySelector(".ink")!.hasAttribute("data-deep")).toBe(true);
    pen.draw([yellow("a", box(0, 0, 100))], style);
    expect(layer.querySelector(".ink")!.hasAttribute("data-deep")).toBe(false);
    pen.destroy();
    expect(layer.children).toHaveLength(0);
    // A late redraw, such as one waiting on fonts, draws nothing.
    pen.draw([yellow("a", box(0, 0, 100))], style);
    expect(layer.children).toHaveLength(0);
    expect(pen.retrace("a")).toBe(false);
  });
});
