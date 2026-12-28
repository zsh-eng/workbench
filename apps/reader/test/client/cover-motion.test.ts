import { describe, expect, it, vi } from "vite-plus/test";
import { holdMenuCover, installCoverHover } from "../../src/features/library/cover-hover";
import {
  coverPointer,
  coverPose,
  createCoverMotion,
  insideCover,
  stepCover,
  type CoverMode,
} from "../../src/features/library/cover-motion";

const rect = { left: 100, top: 100, width: 150, height: 225, right: 250, bottom: 325 } as DOMRect;

describe("library cover motion", () => {
  it("detects the extra margin while limiting pressure to the edge", () => {
    expect(insideCover(rect, { x: 94, y: 120 }, 6)).toBe(true);
    expect(insideCover(rect, { x: 93, y: 120 }, 6)).toBe(false);
    expect(coverPointer(rect, { x: 94, y: 335 })).toEqual({ x: -1, y: 1 });
    expect(coverPointer(rect, { x: 175, y: 212.5 })).toEqual({ x: 0, y: 0 });
  });

  it("lifts immediately on fast passes but waits to open and closes before settling", () => {
    const state = createCoverMotion();
    const point = { x: 0.8, y: -0.2 };
    stepCover(state, point, "quiet", 40);
    expect(state.lift).toBeGreaterThan(0);
    expect(stepCover(state, null, "quiet", 16)).toBe(true);
    for (let i = 0; i < 5; i++) stepCover(state, point, "quiet", 16);
    expect(state.lift).toBeGreaterThan(0);
    expect(state.open).toBe(0);
    for (let i = 0; i < 80; i++) stepCover(state, point, "quiet", 16);
    expect(state.open).toBeGreaterThan(0.99);
    for (let i = 0; i < 8; i++) stepCover(state, null, "quiet", 16);
    expect(state.open).toBeLessThan(state.lift);
  });

  function replay(mode: CoverMode, hz: number) {
    const state = createCoverMotion();
    const dt = 1000 / hz;
    for (const x of [-1, 1, 0]) {
      for (let frame = 0; frame < hz / 2; frame++) stepCover(state, { x, y: -x }, mode, dt);
    }
    return coverPose(state, mode);
  }

  it("replays a sweep at different refresh rates with a stronger preview hinge", () => {
    for (const mode of ["quiet", "hinge"] as const) {
      const reference = replay(mode, 60);
      for (const hz of [30, 90, 120, 144]) {
        const pose = replay(mode, hz);
        expect(pose.yaw).toBeCloseTo(reference.yaw, 2);
        expect(pose.hinge).toBeCloseTo(reference.hinge, 2);
        expect(pose.shine).toBeCloseTo(reference.shine, 4);
      }
    }
    expect(replay("quiet", 60).hinge).toBeLessThan(replay("hinge", 60).hinge);
  });

  it("keeps the enlarged cover close to the library tilt throughout the sweep", () => {
    for (const x of [-1, 0, 1]) {
      for (const y of [-1, 0, 1]) {
        const state = { x, y, lift: 1, open: 1, dwell: 100 };
        const tile = coverPose(state, "quiet");
        const preview = coverPose(state, "hinge");
        for (const axis of ["pitch", "yaw", "roll", "hinge"] as const) {
          expect(Math.abs(preview[axis] - tile[axis])).toBeLessThan(2);
        }
        expect(preview.hinge).toBeLessThan(16);
      }
    }
  });

  it("stays bounded through seeded reversals, stalls and re-entry and always returns to rest", () => {
    for (let seed = 1; seed <= 256; seed++) {
      let value = seed;
      const random = () => {
        value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
        return value / 2 ** 32;
      };
      const state = createCoverMotion();
      const mode = seed % 2 ? "quiet" : "hinge";
      for (let frame = 0; frame < 200; frame++) {
        const point = { x: random() * 400, y: random() * 500 };
        const target = random() < 0.12 ? null : coverPointer(rect, point);
        stepCover(state, target, mode, random() < 0.04 ? 500 : random() * 35);
        const pose = coverPose(state, mode);
        if (
          !Object.values(pose).every(Number.isFinite) ||
          Math.abs(state.x) > 1 ||
          Math.abs(state.y) > 1 ||
          state.lift < 0 ||
          state.lift > 1 ||
          state.open < 0 ||
          state.open > 1 ||
          pose.shine < 0 ||
          pose.shine > 0.2 ||
          pose.hinge < 0 ||
          pose.hinge > 21
        )
          throw new Error(`Unbounded pose at seed ${seed}, frame ${frame}`);
      }
      let frames = 0;
      while (frames < 240 && stepCover(state, null, mode, 1000 / 120)) frames++;
      expect(frames, `seed ${seed}`).toBeLessThan(240);
    }
  });
});
it("bounds queued frames across re-entry, pointer cancellation, motion changes and unmount", () => {
  const shelf = document.createElement("div");
  shelf.dataset.coverSurface = "";
  document.body.append(shelf);
  const covers = Array.from({ length: 4 }, () => {
    const book = document.createElement("span");
    book.dataset.jacket = "quiet";
    book.append(document.createElement("img"));
    book.getBoundingClientRect = () => rect;
    const link = document.createElement("a");
    link.append(book);
    shelf.append(link);
    return book;
  });
  const frames = new Map<number, FrameRequestCallback>();
  let time = performance.now();
  const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
  let id = 0;
  const advance = (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      time += 16;
      const pending = [...frames.values()];
      frames.clear();
      for (const tick of pending) tick(time);
    }
  };
  const move = (target: HTMLElement, pointerType = "mouse") =>
    target.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerType,
        clientX: 180,
        clientY: 220,
      }),
    );
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal("matchMedia", () => media);
  vi.stubGlobal("requestAnimationFrame", (tick: FrameRequestCallback) => {
    frames.set(++id, tick);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  const dispose = installCoverHover(shelf);
  try {
    move(covers[0], "touch");
    expect(frames.size).toBe(0);
    move(covers[0]);
    advance(80);
    expect(frames.size).toBe(0);
    expect(covers[0].hasAttribute("data-tilting")).toBe(true);
    const pose = covers[0].style.getPropertyValue("--pose");
    covers[0].dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2 }));
    expect(covers[0].style.getPropertyValue("--pose")).toBe(pose);
    const release = holdMenuCover(covers[0].parentElement!, { x: 180, y: 220 });
    shelf.dispatchEvent(new PointerEvent("pointerleave"));
    for (const other of covers.slice(1)) {
      move(other);
      advance(80);
      expect(other.hasAttribute("data-tilting")).toBe(false);
      expect(covers[0].hasAttribute("data-tilting")).toBe(true);
      expect(frames.size).toBe(0);
    }
    release?.();
    advance(80);
    expect(shelf.querySelector("[data-tilting]")).toBeNull();
    const lift = () => covers.map((node) => Number(node.style.getPropertyValue("--lift")));
    for (const cover of covers) move(cover);
    advance(1);
    expect(lift().map((value) => value > 0)).toEqual([true, false, false, false]);
    advance(18);
    const falling = lift();
    for (const cover of covers.toReversed()) move(cover);
    advance(8);
    // Both intermediate jackets rise again before touching down.
    expect(lift()[1]).toBeGreaterThan(falling[1]!);
    expect(lift()[2]).toBeGreaterThan(falling[2]!);
    shelf.dispatchEvent(new PointerEvent("pointercancel"));
    const seen = new Set<number>();
    for (const index of [1, 0, 2, 1, 3, 0]) {
      seen.add(index);
      move(covers[index]);
      advance(8);
      expect(frames.size).toBe(1);
      expect(shelf.querySelectorAll("[data-tilting]")).toHaveLength(seen.size);
    }
    shelf.dispatchEvent(new PointerEvent("pointercancel"));
    expect(frames.size).toBe(0);
    move(covers[1]);
    advance(10);
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    move(covers[2]);
    expect(frames.size).toBe(0);
    expect(shelf.querySelector("[data-tilting]")).toBeNull();
    media.matches = true;
    move(covers[1]);
    advance(10);
    dispose?.();
    move(covers[0]);
    expect(frames.size).toBe(0);
    expect(shelf.querySelector("[data-tilting]")).toBeNull();
  } finally {
    dispose?.();
    clock.mockRestore();
    vi.unstubAllGlobals();
    shelf.remove();
  }
});
