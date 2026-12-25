import {
  getHorizontalTapZone,
  isCleanTouchTap,
  isInteractiveTapTarget,
  isReaderScrollGesture,
  MAX_TOUCH_CHROME_GESTURE_DURATION_MS,
  MAX_TOUCH_TAP_DURATION_MS,
  resolveTapNavigationAction,
  TOUCH_TAP_MOVE_TOLERANCE_PX,
} from "@/features/reader/hooks/use-touch-spread-tap-nav";
import { describe, expect, it } from "vite-plus/test";

describe("Reader tap navigation", () => {
  describe("getHorizontalTapZone", () => {
    it("resolves left, center, and right thirds", () => {
      const rect = { left: 0, width: 300 };

      expect(getHorizontalTapZone(0, rect)).toBe("left");
      expect(getHorizontalTapZone(99.9, rect)).toBe("left");

      expect(getHorizontalTapZone(100, rect)).toBe("center");
      expect(getHorizontalTapZone(199.9, rect)).toBe("center");

      expect(getHorizontalTapZone(200, rect)).toBe("right");
      expect(getHorizontalTapZone(299.9, rect)).toBe("right");
    });

    it("falls back to center when container width is invalid", () => {
      expect(getHorizontalTapZone(50, { left: 0, width: 0 })).toBe("center");
      expect(getHorizontalTapZone(50, { left: 0, width: -10 })).toBe("center");
    });
  });

  describe("isCleanTouchTap", () => {
    it("accepts short stationary taps", () => {
      expect(
        isCleanTouchTap({
          startX: 10,
          startY: 10,
          endX: 10 + TOUCH_TAP_MOVE_TOLERANCE_PX,
          endY: 10,
          startedAt: 1000,
          endedAt: 1000 + MAX_TOUCH_TAP_DURATION_MS,
          moved: false,
        }),
      ).toBe(true);
    });

    it("rejects moved or long-press gestures", () => {
      expect(
        isCleanTouchTap({
          startX: 10,
          startY: 10,
          endX: 10,
          endY: 10,
          startedAt: 1000,
          endedAt: 1100,
          moved: true,
        }),
      ).toBe(false);

      expect(
        isCleanTouchTap({
          startX: 10,
          startY: 10,
          endX: 10,
          endY: 10,
          startedAt: 1000,
          endedAt: 1000 + MAX_TOUCH_TAP_DURATION_MS + 1,
          moved: false,
        }),
      ).toBe(false);

      expect(
        isCleanTouchTap({
          startX: 10,
          startY: 10,
          endX: 10 + TOUCH_TAP_MOVE_TOLERANCE_PX + 0.1,
          endY: 10,
          startedAt: 1000,
          endedAt: 1100,
          moved: false,
        }),
      ).toBe(false);
    });
  });

  describe("isReaderScrollGesture", () => {
    it("accepts a quick vertical gesture on reading content", () => {
      const paragraph = document.createElement("p");

      expect(
        isReaderScrollGesture({
          startX: 100,
          startY: 100,
          endX: 105,
          endY: 150,
          startedAt: 1000,
          endedAt: 1500,
          target: paragraph,
          isDefaultPrevented: false,
        }),
      ).toBe(true);
    });

    it("rejects highlighting-style, interactive, and long gestures", () => {
      const paragraph = document.createElement("p");
      const button = document.createElement("button");

      expect(
        isReaderScrollGesture({
          startX: 100,
          startY: 100,
          endX: 150,
          endY: 105,
          startedAt: 1000,
          endedAt: 1200,
          target: paragraph,
          isDefaultPrevented: false,
        }),
      ).toBe(false);

      expect(
        isReaderScrollGesture({
          startX: 100,
          startY: 100,
          endX: 105,
          endY: 150,
          startedAt: 1000,
          endedAt: 1000 + MAX_TOUCH_CHROME_GESTURE_DURATION_MS + 1,
          target: paragraph,
          isDefaultPrevented: false,
        }),
      ).toBe(false);

      expect(
        isReaderScrollGesture({
          startX: 100,
          startY: 100,
          endX: 105,
          endY: 150,
          startedAt: 1000,
          endedAt: 1200,
          target: button,
          isDefaultPrevented: false,
        }),
      ).toBe(false);
    });
  });

  describe("isInteractiveTapTarget", () => {
    it("returns true for highlights and common controls", () => {
      const highlight = document.createElement("mark");
      highlight.setAttribute("data-highlight-id", "h1");

      const button = document.createElement("button");
      const buttonChild = document.createElement("span");
      button.append(buttonChild);

      const link = document.createElement("a");
      link.href = "/reader";

      const editable = document.createElement("div");
      editable.contentEditable = "true";

      expect(isInteractiveTapTarget(highlight)).toBe(true);
      expect(isInteractiveTapTarget(buttonChild)).toBe(true);
      expect(isInteractiveTapTarget(link)).toBe(true);
      expect(isInteractiveTapTarget(editable)).toBe(true);
    });

    it("returns false for non-interactive elements", () => {
      const paragraph = document.createElement("p");
      const span = document.createElement("span");
      paragraph.append(span);

      expect(isInteractiveTapTarget(paragraph)).toBe(false);
      expect(isInteractiveTapTarget(span)).toBe(false);
      expect(isInteractiveTapTarget(null)).toBe(false);
    });
  });

  describe("resolveTapNavigationAction", () => {
    const rect = { left: 0, width: 300 };

    it("maps side-zone non-interactive taps to prev/next", () => {
      const plain = document.createElement("p");

      expect(
        resolveTapNavigationAction({
          clientX: 40,
          rect,
          target: plain,
          isDefaultPrevented: false,
          canGoPrev: true,
          canGoNext: true,
        }),
      ).toBe("prev");

      expect(
        resolveTapNavigationAction({
          clientX: 260,
          rect,
          target: plain,
          isDefaultPrevented: false,
          canGoPrev: true,
          canGoNext: true,
        }),
      ).toBe("next");
    });

    it("returns toggleChrome for center taps", () => {
      const plain = document.createElement("p");

      expect(
        resolveTapNavigationAction({
          clientX: 150,
          rect,
          target: plain,
          isDefaultPrevented: false,
          canGoPrev: true,
          canGoNext: true,
        }),
      ).toBe("toggleChrome");
    });

    it("returns null for interactive taps or prevented events", () => {
      const plain = document.createElement("p");
      const highlight = document.createElement("mark");
      highlight.setAttribute("data-highlight-id", "h2");

      expect(
        resolveTapNavigationAction({
          clientX: 40,
          rect,
          target: highlight,
          isDefaultPrevented: false,
          canGoPrev: true,
          canGoNext: true,
        }),
      ).toBeNull();

      expect(
        resolveTapNavigationAction({
          clientX: 260,
          rect,
          target: plain,
          isDefaultPrevented: true,
          canGoPrev: true,
          canGoNext: true,
        }),
      ).toBeNull();
    });

    it("respects canGoPrev/canGoNext guards", () => {
      const plain = document.createElement("p");

      expect(
        resolveTapNavigationAction({
          clientX: 40,
          rect,
          target: plain,
          isDefaultPrevented: false,
          canGoPrev: false,
          canGoNext: true,
        }),
      ).toBeNull();

      expect(
        resolveTapNavigationAction({
          clientX: 260,
          rect,
          target: plain,
          isDefaultPrevented: false,
          canGoPrev: true,
          canGoNext: false,
        }),
      ).toBeNull();
    });
  });
});

it.each([40, 150, 260])(
  "dismisses visible chrome at x=%i even at a book boundary",
  (clientX) => {
    const options = {
      clientX,
      rect: { left: 0, width: 300 },
      target: document.createElement("p"),
      isDefaultPrevented: false,
      canGoNext: false,
      canGoPrev: false,
      chromeVisible: true,
    };
    expect(resolveTapNavigationAction(options)).toBe("hideChrome");
    expect(
      resolveTapNavigationAction({ ...options, isDefaultPrevented: true }),
    ).toBeNull();
    expect(
      resolveTapNavigationAction({
        ...options,
        target: document.createElement("button"),
      }),
    ).toBeNull();
  },
);
