import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import { animate, useMotionValue, useReducedMotion } from "motion/react";
import { dispatchReaderTouchTapHandled } from "./reader-interaction-events";

type TapZone = "left" | "center" | "right";
type TapNavigationAction =
  | "prev"
  | "next"
  | "toggleChrome"
  | "hideChrome"
  | null;
type TouchPressSource = "pointer" | "touch";

/**
 * Pull to scroll (scroll-mode prototype). An upward drag first lifts the
 * progress peek; travel past the peek's height hands over to the pull, which
 * moves the text instead. With the chrome showing there is no peek, so the
 * pull starts at once.
 */
export interface TouchPullHandlers {
  canStart: () => boolean;
  start: () => boolean;
  /** Finger travel beyond the peek, in pixels. */
  move: (distance: number) => void;
  /** Release; zero cancels. */
  end: (distance: number) => void;
}

interface UseTouchSpreadTapNavOptions {
  containerRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  pull?: TouchPullHandlers;
  onNextSpread: () => void;
  onPrevSpread: () => void;
  onShowChrome?: () => void;
  onHideChrome?: () => void;
  onDismissSelection?: () => void;
  chromeVisible?: boolean;
  canGoNext: boolean;
  canGoPrev: boolean;
}

interface TouchPressState {
  source: TouchPressSource;
  id: number;
  startX: number;
  startY: number;
  startedAt: number;
  target: EventTarget | null;
  moved: boolean;
  axis:
    | "pending"
    | "horizontal"
    | "down"
    | "peek"
    | "pull"
    | "blocked"
    | "selection";
  peekStartOffset: number;
  /** The pull took over; finger travel beyond the peek. */
  pulling: boolean;
  pullDistance: number;
  pullOriginY: number;
}

interface TouchTapCandidate {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  startedAt: number;
  endedAt: number;
  moved: boolean;
}

interface ResolveTapNavigationActionOptions {
  chromeVisible?: boolean;
  clientX: number;
  rect: Pick<DOMRectReadOnly, "left" | "width">;
  target: EventTarget | null;
  isDefaultPrevented: boolean;
  canGoNext: boolean;
  canGoPrev: boolean;
}

const HIGHLIGHT_TARGET_SELECTOR = "[data-highlight-id]";
const CONTROL_TARGET_SELECTOR = [
  "button",
  // Images own taps but still let a drag turn a page or start Scroll.
  "[role='button']:not([data-lightbox])",
  "a[href]",
  "input",
  "textarea",
  "select",
  "[contenteditable='true']",
  "[contenteditable='']",
  // A table wider than the page scrolls sideways under the finger.
  "[data-reader-table-scroll]",
].join(", ");
const INTERACTIVE_TARGET_SELECTOR = `[data-lightbox], ${HIGHLIGHT_TARGET_SELECTOR}, ${CONTROL_TARGET_SELECTOR}`;

export const TOUCH_TAP_MOVE_TOLERANCE_PX = 10;
export const MAX_TOUCH_TAP_DURATION_MS = 450;
export const MAX_TOUCH_CHROME_GESTURE_DURATION_MS = 700;

function getTargetElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

export function getHorizontalTapZone(
  clientX: number,
  rect: Pick<DOMRectReadOnly, "left" | "width">,
): TapZone {
  if (rect.width <= 0) return "center";

  const normalizedX = (clientX - rect.left) / rect.width;
  if (normalizedX < 1 / 3) return "left";
  if (normalizedX < 2 / 3) return "center";
  return "right";
}

function matchesTargetSelector(
  target: EventTarget | null,
  selector: string,
): boolean {
  const element = getTargetElement(target);
  if (!element) return false;

  if (element instanceof HTMLElement && element.isContentEditable) {
    return true;
  }

  return element.closest(selector) !== null;
}

/**
 * A tap on a highlight or a control belongs to that element, not to page
 * navigation.
 */
export function isInteractiveTapTarget(target: EventTarget | null): boolean {
  return matchesTargetSelector(target, INTERACTIVE_TARGET_SELECTOR);
}

/**
 * A drag that starts on a control belongs to that control. A highlight owns
 * only its tap, so a horizontal drag that starts on one still turns the page.
 */
export function isControlTarget(target: EventTarget | null): boolean {
  return matchesTargetSelector(target, CONTROL_TARGET_SELECTOR);
}

export function hasExceededTouchTapMoveTolerance(
  startX: number,
  startY: number,
  clientX: number,
  clientY: number,
): boolean {
  return (
    Math.hypot(clientX - startX, clientY - startY) > TOUCH_TAP_MOVE_TOLERANCE_PX
  );
}

export function isCleanTouchTap(candidate: TouchTapCandidate): boolean {
  if (candidate.moved) return false;
  if (candidate.endedAt - candidate.startedAt > MAX_TOUCH_TAP_DURATION_MS) {
    return false;
  }

  return !hasExceededTouchTapMoveTolerance(
    candidate.startX,
    candidate.startY,
    candidate.endX,
    candidate.endY,
  );
}

export function hasActiveTextSelection(): boolean {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString());
}

/** Leave taps on the selected words and native handles to the browser. */
export function dismissOutsideSelection(
  x: number,
  y: number,
  dismiss?: () => void,
): boolean {
  if (!dismiss) return false;
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return false;
  const clearance = 22;
  const rects = Array.from(selection.getRangeAt(0).getClientRects());
  if (
    !rects.length ||
    rects.some(
      (rect) =>
        x >= rect.left - clearance &&
        x <= rect.right + clearance &&
        y >= rect.top - clearance &&
        y <= rect.bottom + clearance,
    )
  )
    return false;
  dismiss();
  return true;
}

export function isReaderScrollGesture(candidate: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  startedAt: number;
  endedAt: number;
  target: EventTarget | null;
  isDefaultPrevented: boolean;
}): boolean {
  if (candidate.isDefaultPrevented) return false;
  if (isInteractiveTapTarget(candidate.target)) return false;
  if (
    candidate.endedAt - candidate.startedAt >
    MAX_TOUCH_CHROME_GESTURE_DURATION_MS
  ) {
    return false;
  }

  const distanceX = Math.abs(candidate.endX - candidate.startX);
  // Upward drags belong to the temporary footer peek, including on release.
  const distanceY = candidate.endY - candidate.startY;

  return distanceY > TOUCH_TAP_MOVE_TOLERANCE_PX && distanceY > distanceX;
}

function clearDomSelectionSoon(): void {
  window.getSelection()?.removeAllRanges();
  window.setTimeout(() => window.getSelection()?.removeAllRanges(), 80);
  window.setTimeout(() => window.getSelection()?.removeAllRanges(), 240);
}

export function resolveTapNavigationAction(
  options: ResolveTapNavigationActionOptions,
): TapNavigationAction {
  const { clientX, rect, target, isDefaultPrevented, canGoNext, canGoPrev } =
    options;

  if (isDefaultPrevented) return null;
  if (isInteractiveTapTarget(target)) return null;
  if (options.chromeVisible) return "hideChrome";

  const zone = getHorizontalTapZone(clientX, rect);

  if (zone === "left") return canGoPrev ? "prev" : null;
  if (zone === "right") return canGoNext ? "next" : null;
  return "toggleChrome";
}

/**
 * Handles the exposed touch reading surface only.
 *
 * A clean tap dismisses visible chrome before any page navigation. Horizontal
 * swipes remain available to the swipe recognizer. An upward drag
 * lifts the progress peek until release. Long presses retain native selection.
 */
export function useTouchSpreadTapNav(options: UseTouchSpreadTapNavOptions) {
  const {
    containerRef,
    enabled,
    onNextSpread,
    onPrevSpread,
    onShowChrome,
    onHideChrome,
    onDismissSelection,
    chromeVisible = false,
    canGoNext,
    canGoPrev,
    pull,
  } = options;

  const pressRef = useRef<TouchPressState | null>(null);
  const lastHandledTapRef = useRef<{ at: number; x: number } | null>(null);
  const peekOffset = useMotionValue(0);
  const peekHeight = useMotionValue(0);
  const prefersReducedMotion = useReducedMotion();

  // Native listeners keep their lifetime but use committed navigation state.
  const showChrome = useEffectEvent(() => onShowChrome?.());
  const dismissSelection = useEffectEvent((x: number, y: number) =>
    dismissOutsideSelection(x, y, onDismissSelection),
  );
  const hideChromeForPull = useEffectEvent(() => onHideChrome?.());
  const canPeek = useEffectEvent(() => !chromeVisible);
  const pullCanStart = useEffectEvent(() => pull?.canStart() ?? false);
  const pullStart = useEffectEvent(() => pull?.start() ?? false);
  const pullMove = useEffectEvent((distance: number) => pull?.move(distance));
  const pullEnd = useEffectEvent((distance: number) => pull?.end(distance));
  const navigateForTap = useEffectEvent(
    (
      clientX: number,
      target: EventTarget | null,
      isDefaultPrevented: boolean,
      preventDefault: () => void,
    ) => {
      const container = containerRef.current;
      if (!container) return false;
      const action = resolveTapNavigationAction({
        clientX,
        rect: container.getBoundingClientRect(),
        target,
        isDefaultPrevented,
        chromeVisible,
        canGoNext,
        canGoPrev,
      });
      if (!action) return false;
      preventDefault();
      if (action === "prev") onPrevSpread();
      else if (action === "next") onNextSpread();
      else if (action === "hideChrome") onHideChrome?.();
      else onShowChrome?.();
      return true;
    },
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !enabled) return;

    const endPeek = () => {
      peekOffset.stop();
      if (prefersReducedMotion) {
        peekOffset.set(0);
        return;
      }
      // Always return below the viewport, with no release threshold or bounce.
      animate(peekOffset, 0, {
        type: "tween",
        duration: 0.18,
        ease: "easeOut",
      });
    };

    const releasePeekCapture = (press: TouchPressState) => {
      if (press.source !== "pointer" || press.axis !== "peek") return;
      if (container.hasPointerCapture(press.id)) {
        container.releasePointerCapture(press.id);
      }
    };

    const cancelPress = () => {
      const press = pressRef.current;
      pressRef.current = null;
      if (press?.pulling) pullEnd(0);
      if (!press || press.axis !== "peek") return;
      releasePeekCapture(press);
      endPeek();
    };

    const beginPull = (press: TouchPressState, originY: number): boolean => {
      if (!pullCanStart() || !pullStart()) return false;
      press.pulling = true;
      press.pullOriginY = originY;
      return true;
    };

    const movePress = (
      press: TouchPressState,
      clientX: number,
      clientY: number,
      event: PointerEvent | TouchEvent,
    ) => {
      const dx = clientX - press.startX;
      const dy = clientY - press.startY;
      if (
        hasExceededTouchTapMoveTolerance(
          press.startX,
          press.startY,
          clientX,
          clientY,
        )
      ) {
        press.moved = true;
      }
      if (Math.max(Math.abs(dx), Math.abs(dy)) < TOUCH_TAP_MOVE_TOLERANCE_PX) {
        if (press.axis !== "peek" && press.axis !== "pull") return;
      }

      if (press.axis === "pending") {
        press.axis = "blocked";
        if (event.defaultPrevented || hasActiveTextSelection()) return;
        if (
          isControlTarget(press.target) ||
          matchesTargetSelector(press.target, HIGHLIGHT_TARGET_SELECTOR)
        )
          return;
        if (Math.abs(dx) > Math.abs(dy)) {
          press.axis = "horizontal";
          return;
        }
        if (dy > 0) {
          press.axis = "down";
          return;
        }
        if (Date.now() - press.startedAt > MAX_TOUCH_TAP_DURATION_MS) return;
        if (!canPeek()) {
          // No peek with the chrome showing: the pull starts at once.
          if (!beginPull(press, clientY)) return;
          hideChromeForPull();
          press.axis = "pull";
          if (press.source === "pointer") container.setPointerCapture(press.id);
        } else {
          press.axis = "peek";
          peekOffset.stop();
          press.peekStartOffset = peekOffset.get();
          if (press.source === "pointer") container.setPointerCapture(press.id);
        }
      }

      if (press.axis === "pull") {
        event.preventDefault();
        press.pullDistance = Math.max(0, press.pullOriginY - clientY);
        pullMove(press.pullDistance);
        return;
      }
      if (press.axis !== "peek") return;
      event.preventDefault();
      const travel = press.peekStartOffset - dy;
      const height = peekHeight.get();
      if (travel > height && !press.pulling) {
        beginPull(press, clientY);
      }
      if (press.pulling) {
        // The peek recedes as the text takes over.
        press.pullDistance = Math.max(0, press.pullOriginY - clientY);
        pullMove(press.pullDistance);
        peekOffset.set(Math.max(0, height - press.pullDistance * 1.5));
        return;
      }
      peekOffset.set(Math.max(0, Math.min(height, travel)));
    };

    const markHandled = (x: number) => {
      lastHandledTapRef.current = { at: Date.now(), x };
    };

    const wasRecentlyHandled = (x: number): boolean => {
      const last = lastHandledTapRef.current;
      if (!last) return false;

      const withinTimeWindow = Date.now() - last.at < 400;
      const withinDistanceWindow = Math.abs(last.x - x) <= 3;
      return withinTimeWindow && withinDistanceWindow;
    };

    const handleHandledTap = (clientX: number) => {
      markHandled(clientX);
      dispatchReaderTouchTapHandled();
      clearDomSelectionSoon();
    };

    const finishTouchPress = (
      press: TouchPressState,
      clientX: number,
      clientY: number,
      endTarget: EventTarget | null,
      isDefaultPrevented: boolean,
      preventDefault: () => void,
    ) => {
      const endedAt = Date.now();
      if (press.pulling) {
        preventDefault();
        markHandled(clientX);
        pullEnd(Math.max(0, press.pullOriginY - clientY));
        if (press.source === "pointer" && container.hasPointerCapture(press.id))
          container.releasePointerCapture(press.id);
        if (press.axis === "peek") endPeek();
        return;
      }
      if (press.axis === "peek") {
        preventDefault();
        markHandled(clientX);
        releasePeekCapture(press);
        endPeek();
        return;
      }
      const isCleanTap = isCleanTouchTap({
        startX: press.startX,
        startY: press.startY,
        endX: clientX,
        endY: clientY,
        startedAt: press.startedAt,
        endedAt,
        moved: press.moved,
      });

      // A browser can keep the selection and skip the compatibility click.
      // An outside tap dismisses the tools and never also turns a page.
      if (press.axis === "selection") {
        if (
          isCleanTap &&
          !isDefaultPrevented &&
          !isInteractiveTapTarget(press.target ?? endTarget) &&
          dismissSelection(press.startX, press.startY)
        ) {
          preventDefault();
          markHandled(clientX);
        }
        return;
      }

      if (
        press.axis !== "horizontal" &&
        press.axis !== "blocked" &&
        isReaderScrollGesture({
          startX: press.startX,
          startY: press.startY,
          endX: clientX,
          endY: clientY,
          startedAt: press.startedAt,
          endedAt,
          target: press.target ?? endTarget,
          isDefaultPrevented,
        }) &&
        !hasActiveTextSelection()
      ) {
        showChrome();
        return;
      }

      if (!isCleanTap || hasActiveTextSelection()) return;

      const handled = navigateForTap(
        clientX,
        press.target ?? endTarget,
        isDefaultPrevented,
        preventDefault,
      );
      if (handled) handleHandledTap(clientX);
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse") return;
      if (event.button !== 0) return;
      if (event.isPrimary === false || pressRef.current) {
        cancelPress();
        return;
      }

      pressRef.current = {
        source: "pointer",
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startedAt: Date.now(),
        target: event.target,
        moved: false,
        axis: hasActiveTextSelection() ? "selection" : "pending",
        peekStartOffset: 0,
        pulling: false,
        pullDistance: 0,
        pullOriginY: 0,
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      const press = pressRef.current;
      if (
        !press ||
        press.source !== "pointer" ||
        press.id !== event.pointerId
      ) {
        return;
      }

      movePress(press, event.clientX, event.clientY, event);
    };

    const onPointerUp = (event: PointerEvent) => {
      const press = pressRef.current;
      if (
        !press ||
        press.source !== "pointer" ||
        press.id !== event.pointerId
      ) {
        return;
      }

      pressRef.current = null;
      finishTouchPress(
        press,
        event.clientX,
        event.clientY,
        event.target,
        event.defaultPrevented,
        () => event.preventDefault(),
      );
    };

    const onPointerCancel = (event: PointerEvent) => {
      const press = pressRef.current;
      if (press && press.source === "pointer" && press.id === event.pointerId) {
        cancelPress();
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      if (window.PointerEvent) return;
      if (event.touches.length !== 1) {
        cancelPress();
        return;
      }

      const touch = event.touches.item(0);
      if (!touch) return;

      pressRef.current = {
        source: "touch",
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        startedAt: Date.now(),
        target: event.target,
        moved: false,
        axis: hasActiveTextSelection() ? "selection" : "pending",
        peekStartOffset: 0,
        pulling: false,
        pullDistance: 0,
        pullOriginY: 0,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const press = pressRef.current;
      if (!press || press.source !== "touch") return;

      const touch = Array.from(event.touches).find(
        (candidate) => candidate.identifier === press.id,
      );
      if (!touch) return;

      movePress(press, touch.clientX, touch.clientY, event);
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (window.PointerEvent) return;
      const press = pressRef.current;
      if (!press || press.source !== "touch") return;

      const touch = event.changedTouches.item(0);
      if (!touch) return;
      if (touch.identifier !== press.id) return;
      pressRef.current = null;

      if (press.axis !== "peek" && wasRecentlyHandled(touch.clientX)) return;

      finishTouchPress(
        press,
        touch.clientX,
        touch.clientY,
        event.target,
        event.defaultPrevented,
        () => event.preventDefault(),
      );
    };

    const onTouchCancel = () => {
      if (pressRef.current?.source === "touch") {
        cancelPress();
      }
    };

    const onLostPointerCapture = (event: PointerEvent) => {
      if (event.target === container) onPointerCancel(event);
    };
    const onSelectionChange = () => {
      if (hasActiveTextSelection()) cancelPress();
    };

    // A handled touch can still produce a compatibility click on Android.
    const onClick = (event: MouseEvent) => {
      if (event.detail === 0 || isInteractiveTapTarget(event.target)) return;
      if (!wasRecentlyHandled(event.clientX)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    container.addEventListener("click", onClick, true);
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("pointercancel", onPointerCancel);
    container.addEventListener("lostpointercapture", onLostPointerCapture);
    container.addEventListener("touchstart", onTouchStart);
    container.addEventListener("touchmove", onTouchMove, { passive: false });
    container.addEventListener("touchend", onTouchEnd);
    container.addEventListener("touchcancel", onTouchCancel);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("blur", cancelPress);

    return () => {
      container.removeEventListener("click", onClick, true);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerCancel);
      container.removeEventListener("lostpointercapture", onLostPointerCapture);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("touchend", onTouchEnd);
      container.removeEventListener("touchcancel", onTouchCancel);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("blur", cancelPress);
      cancelPress();
      peekOffset.stop();
      peekOffset.set(0);
    };
  }, [containerRef, enabled, peekOffset, peekHeight, prefersReducedMotion]);

  return { offset: peekOffset, height: peekHeight };
}
