import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { prefetchOnDwell } from "../../src/features/library/book-prefetch";

const link = document.createElement("a");
const prefetch = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  prefetch.mockClear();
  document.body.append(link);
  prefetchOnDwell(link, { clientX: 10, clientY: 10 }, prefetch);
});

afterEach(() => {
  link.dispatchEvent(new Event("pointerleave"));
  link.remove();
  vi.useRealTimers();
});

it("waits through slow movement, tolerates jitter and prefetches only once", () => {
  for (const clientX of [13, 16, 19, 22]) {
    vi.advanceTimersByTime(140);
    link.dispatchEvent(new PointerEvent("pointermove", { clientX, clientY: 10 }));
  }
  vi.advanceTimersByTime(319);
  link.dispatchEvent(new PointerEvent("pointermove", { clientX: 24, clientY: 9 }));
  expect(prefetch).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(prefetch).toHaveBeenCalledOnce();
  link.dispatchEvent(new PointerEvent("pointermove", { clientX: 80 }));
  vi.advanceTimersByTime(400);
  expect(prefetch).toHaveBeenCalledOnce();
});

it.each(["pointerleave", "pointerdown", "contextmenu", "pointercancel", "scroll", "blur"])(
  "cancels on %s just before the deadline",
  (type) => {
    vi.advanceTimersByTime(319);
    (type === "blur" ? window : link).dispatchEvent(new Event(type));
    vi.advanceTimersByTime(400);
    expect(prefetch).not.toHaveBeenCalled();
  },
);

it("skips a link removed during the delay", () => {
  link.remove();
  vi.advanceTimersByTime(400);
  expect(prefetch).not.toHaveBeenCalled();
});
