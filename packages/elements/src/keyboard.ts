import {
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect, useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { animateSpring, SPRINGS, type SpringAnimationHandle } from "./spring";

function isTextField(element: Element | null): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement &&
      !["button", "checkbox", "radio", "range", "submit"].includes(
        element.type,
      )) ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

function orientationKey(): string {
  if (typeof window === "undefined") return "portrait";
  return window.innerWidth > window.innerHeight ? "landscape" : "portrait";
}

const STORAGE_PREFIX = "wb:smooth-kb-height:";
const memoryHeightCache = new Map<string, number>();

function readCachedKeyboardHeight(storageKeyPrefix: string): number | null {
  const key = `${storageKeyPrefix}${orientationKey()}`;
  const inMemory = memoryHeightCache.get(key);
  if (inMemory) return inMemory;
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? Number(raw) : 0;
    if (Number.isFinite(parsed) && parsed >= 120 && parsed <= 600) {
      memoryHeightCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage access errors in private browsing.
  }
  return null;
}

function writeCachedKeyboardHeight(
  storageKeyPrefix: string,
  height: number,
): void {
  if (height < 120 || height > 600) return;
  const key = `${storageKeyPrefix}${orientationKey()}`;
  memoryHeightCache.set(key, height);
  try {
    window.localStorage.setItem(key, String(height));
  } catch {
    // Ignore storage quota errors.
  }
}

/**
 * Computes the upward lift for a bottom-docked bar (composer, action pill,
 * sheet footer) as the keyboard rises from `0 -> referenceHeight`, smoothly
 * absorbing the resting home-indicator safe-area inset so the bar lands
 * `keyboardGap` px above the keyboard on both real iOS devices and framed
 * previews.
 */
export function computeKeyboardDockLift(
  keyboardHeight: number,
  referenceHeight: number,
  safeBottomPx: number,
  keyboardGap = 10,
): number {
  if (keyboardHeight <= 0) return 0;
  const safeOverlap = Math.max(0, safeBottomPx - keyboardGap);
  const ratio =
    referenceHeight > 0
      ? Math.min(keyboardHeight, referenceHeight) / referenceHeight
      : 1;
  return Math.max(0, keyboardHeight - ratio * safeOverlap);
}

export interface SmoothKeyboardOptions {
  /** Container owning the text field(s) to track. */
  container: HTMLElement | null;
  /**
   * When true (e.g., framed desktop prototype using a simulated keyboard),
   * bypasses `window.visualViewport` and lets the caller drive open/close
   * directly via `animateTo(height)` or `setHeight(height)`.
   */
  simulated?: boolean;
  /** Honors prefers-reduced-motion. */
  reducedMotion?: boolean;
  /** Optional localStorage prefix for per-orientation keyboard height cache. */
  storageKeyPrefix?: string;
  /**
   * Reset Safari's transient document pan (`window.scrollTo(0, 0)`) when
   * `visualViewport.offsetTop > 0` while typing. Leave `true` (default) for
   * apps that scroll an internal container; set `false` on document-scrolling
   * pages so focusing an input never resets `window.scrollY`.
   */
  resetWindowScroll?: boolean;
  /** Called right before the keyboard begins animating toward open or close. */
  onTransitionStart?: (targetHeight: number) => void;
  /** Called once the keyboard motion settles at its target height. */
  onTransitionEnd?: (settledHeight: number) => void;
}

export interface SmoothKeyboardHandle {
  /** Current keyboard height in CSS pixels (0 = closed, >0 = open). */
  getHeight: () => number;
  /** Current velocity in px/s. */
  getVelocity: () => number;
  /** Imperatively set height (e.g., during an interactive drag scrub). */
  setHeight: (height: number) => void;
  /** Subscribe to every frame's keyboard height change (0 React re-renders). */
  subscribe: (listener: (height: number) => void) => () => void;
  /** Animate keyboard height toward `target` on the UIKit keyboard spring. */
  animateTo: (target: number, velocity?: number, catchUp?: boolean) => void;
  /** Cancel any running spring (e.g., when interactive drag starts). */
  stop: () => void;
}

/**
 * Headless, zero-dependency smooth keyboard height tracker for mobile web
 * (iOS Safari / PWA & Android Chrome):
 *
 * - **Predictive t=0ms open & close (iOS Safari / WKWebView)**:
 *   Caches measured keyboard height per orientation in `localStorage` so both
 *   `focusin` and `focusout` launch immediately on `SPRINGS.keyboard` (~240ms)
 *   without waiting for Safari's late `visualViewport.resize`. Late confirmations
 *   retarget on `SPRINGS.keyboardCatchup` (~155ms) preserving velocity.
 * - **Android Chrome**: detects live per-frame resize streams (>=3 rapid ticks
 *   <40ms apart) and tracks 1:1 directly, firing `onTransitionEnd` after 90ms idle.
 * - **Safari layout-scroll guard**: resets `window.scrollTo(0, 0)` on transient
 *   `visualViewport.offsetTop > 0` without letting stale `offsetTop` dip `kbY`.
 */
export function useSmoothKeyboard({
  container,
  simulated = false,
  reducedMotion = false,
  storageKeyPrefix = STORAGE_PREFIX,
  resetWindowScroll = true,
  onTransitionStart,
  onTransitionEnd,
}: SmoothKeyboardOptions): SmoothKeyboardHandle {
  const heightRef = useRef(0);
  const velocityRef = useRef(0);
  const listenersRef = useRef(new Set<(height: number) => void>());
  const animRef = useRef<SpringAnimationHandle | null>(null);
  const targetRef = useRef(0);
  const lastResizeTimeRef = useRef(0);
  const lastResizeValueRef = useRef(0);
  const rapidStreakRef = useRef(0);
  const rapidIdleTimerRef = useRef<number>(0);
  const callbacksRef = useRef({ onTransitionStart, onTransitionEnd });
  useLayoutEffect(() => {
  callbacksRef.current = { onTransitionStart, onTransitionEnd };
  });

  const emitHeight = useCallback((next: number, vel = 0) => {
    heightRef.current = next;
    velocityRef.current = vel;
    for (const listener of listenersRef.current) {
      listener(next);
    }
  }, []);

  const stop = useCallback(() => {
    window.clearTimeout(rapidIdleTimerRef.current);
    animRef.current?.stop();
    animRef.current = null;
    targetRef.current = -1;
  }, []);

  const animateTo = useCallback(
    (target: number, velocity?: number, catchUp = false) => {
      window.clearTimeout(rapidIdleTimerRef.current);
      const clamped = Math.max(0, Math.round(target));
      const prevTarget = targetRef.current;
      targetRef.current = clamped;

      // Never re-fire onTransitionStart/End when already settled at `clamped`
      // (e.g., Safari visualViewport scroll/address-bar ticks while closed) or
      // restart an already-closing spring when Safari's delayed resize arrives.
      const alreadyAtOrAnimatingTo =
        clamped === prevTarget &&
        (Boolean(animRef.current) ||
          Math.abs(heightRef.current - clamped) <= 0.5);
      if (alreadyAtOrAnimatingTo) {
        if (!animRef.current || clamped === 0) return;
      } else {
        callbacksRef.current.onTransitionStart?.(clamped);
      }

      animRef.current?.stop();
      animRef.current = null;

      if (reducedMotion || Math.abs(heightRef.current - clamped) < 0.5) {
        emitHeight(clamped, 0);
        callbacksRef.current.onTransitionEnd?.(clamped);
        return;
      }

      animRef.current = animateSpring(
        heightRef.current,
        clamped,
        catchUp ? SPRINGS.keyboardCatchup : SPRINGS.keyboard,
        {
          velocity: velocity ?? velocityRef.current,
          threshold: 0.25,
          onUpdate: (val, vel) => emitHeight(val, vel),
          onComplete: () => {
            animRef.current = null;
            callbacksRef.current.onTransitionEnd?.(clamped);
          },
        },
      );
    },
    [reducedMotion, emitHeight],
  );

  const subscribe = useCallback((listener: (height: number) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getHeight = useCallback(() => heightRef.current, []);
  const getVelocity = useCallback(() => velocityRef.current, []);
  const setHeight = useCallback(
    (next: number) => emitHeight(Math.max(0, next), 0),
    [emitHeight],
  );

  // Cancel any running spring on unmount (including `simulated: true` mode).
  useEffect(() => stop, [stop]);

  useEffect(() => {
    if (simulated || !container || typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;

    let focusOutFrame = 0;

    const readViewport = (fromResize: boolean) => {
      if (Math.abs(viewport.scale - 1) > 0.01) return;

      const activeInside =
        container.contains(document.activeElement) &&
        isTextField(document.activeElement);

      const hadSafariPan =
        resetWindowScroll && viewport.offsetTop > 0 && activeInside;
      if (hadSafariPan) {
        window.scrollTo(0, 0);
      }

      const layoutHeight =
        document.documentElement.clientHeight || window.innerHeight;
      const rawKeyboardHeight = Math.max(
        0,
        Math.round(layoutHeight - viewport.height),
      );
      // When we just reset Safari's transient layout pan (`window.scrollTo(0, 0)`),
      // `viewport.offsetTop` is still stale on this tick — use `rawKeyboardHeight`
      // so height never dips downward and bounces back.
      const effectiveInset = hadSafariPan
        ? rawKeyboardHeight
        : Math.max(
            0,
            Math.round(layoutHeight - viewport.height - viewport.offsetTop),
          );

      if (rawKeyboardHeight >= 120) {
        writeCachedKeyboardHeight(storageKeyPrefix, rawKeyboardHeight);
      }

      // Ignore stale non-zero ticks after predictive focusout already began closing.
      if (!activeInside && targetRef.current === 0 && effectiveInset > 0) {
        return;
      }

      if (fromResize) {
        const now = performance.now();
        const dt = now - lastResizeTimeRef.current;
        const prevInset = lastResizeValueRef.current;
        lastResizeTimeRef.current = now;
        lastResizeValueRef.current = effectiveInset;

        if (
          dt > 0 &&
          dt < 40 &&
          Math.abs(effectiveInset - prevInset) > 0 &&
          effectiveInset > 0
        ) {
          rapidStreakRef.current += 1;
        } else {
          rapidStreakRef.current = 0;
        }

        // True per-frame native stream (Android Chrome): track 1:1 directly,
        // and fire `onTransitionEnd` once the resize stream settles (~90ms idle).
        if (rapidStreakRef.current >= 3 && activeInside) {
          window.clearTimeout(rapidIdleTimerRef.current);
          animRef.current?.stop();
          animRef.current = null;
          if (targetRef.current !== effectiveInset) {
            callbacksRef.current.onTransitionStart?.(effectiveInset);
            targetRef.current = effectiveInset;
          }
          emitHeight(effectiveInset, 0);
          rapidIdleTimerRef.current = window.setTimeout(() => {
            rapidStreakRef.current = 0;
            callbacksRef.current.onTransitionEnd?.(targetRef.current);
          }, 90);
          return;
        }
      }

      animateTo(activeInside ? effectiveInset : 0, undefined, true);
    };

    const handleVisualResize = () => readViewport(true);
    const handleViewportScroll = () => readViewport(false);

    const handleFocusIn = (event: FocusEvent) => {
      cancelAnimationFrame(focusOutFrame);
      if (!isTextField(event.target as Element | null)) return;
      const cached = readCachedKeyboardHeight(storageKeyPrefix);
      const layoutHeight =
        document.documentElement.clientHeight || window.innerHeight;
      const live = Math.max(
        0,
        Math.round(layoutHeight - viewport.height - viewport.offsetTop),
      );
      const predicted = live > 0 ? live : (cached ?? 0);
      if (predicted > 0) {
        animateTo(predicted, undefined, false);
      }
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (
        !isTextField(event.target as Element | null) &&
        heightRef.current <= 0.5 &&
        targetRef.current <= 0
      ) {
        return;
      }
      cancelAnimationFrame(focusOutFrame);
      focusOutFrame = requestAnimationFrame(() => {
        const stillTyping =
          container.contains(document.activeElement) &&
          isTextField(document.activeElement);
        if (!stillTyping) {
          animateTo(0, undefined, false);
        }
      });
    };

    viewport.addEventListener("resize", handleVisualResize);
    viewport.addEventListener("scroll", handleViewportScroll);
    container.addEventListener("focusin", handleFocusIn);
    container.addEventListener("focusout", handleFocusOut);

    // Sync immediately if the container mounted with an already-focused field.
    if (
      container.contains(document.activeElement) &&
      isTextField(document.activeElement)
    ) {
      const cached = readCachedKeyboardHeight(storageKeyPrefix);
      const layoutHeight =
        document.documentElement.clientHeight || window.innerHeight;
      const live = Math.max(
        0,
        Math.round(layoutHeight - viewport.height - viewport.offsetTop),
      );
      const initial = live > 0 ? live : (cached ?? 0);
      if (initial > 0) {
        animateTo(initial, undefined, false);
      }
    }

    return () => {
      cancelAnimationFrame(focusOutFrame);
      stop();
      rapidStreakRef.current = 0;
      targetRef.current = 0;
      emitHeight(0, 0);
      viewport.removeEventListener("resize", handleVisualResize);
      viewport.removeEventListener("scroll", handleViewportScroll);
      container.removeEventListener("focusin", handleFocusIn);
      container.removeEventListener("focusout", handleFocusOut);
    };
  }, [
    simulated,
    container,
    storageKeyPrefix,
    resetWindowScroll,
    animateTo,
    stop,
    emitHeight,
  ]);

  return useMemo(
    () => ({ getHeight, getVelocity, setHeight, subscribe, animateTo, stop }),
    [getHeight, getVelocity, setHeight, subscribe, animateTo, stop],
  );
}

export interface KeyboardPinnedScrollOptions {
  /** Scroll container (`overflow-y: auto`) using `--kb-top-comp` and `--kb-bottom-comp`. */
  scrollerRef: RefObject<HTMLElement | null>;
  /** Inner content track translated on the GPU during keyboard open/close only. */
  trackRef: RefObject<HTMLElement | null>;
  /** Computes dock lift from raw keyboard height (see `computeKeyboardDockLift`). */
  computeDockLift: (keyboardHeight: number) => number;
  /** Returns current live keyboard height in CSS px. */
  getKeyboardHeight: () => number;
  /** Optional hook to keep a pre-resize scroll snapshot synced when `--kb-top-comp` shifts `scrollTop`. */
  onScrollTopAdjusted?: (delta: number) => void;
  /** Called right when a close transition starts (e.g., to hide floating headers or clear send pins). */
  onDismissStart?: () => void;
  /** Called right after a close transition finishes settling at `0` (after `--kb-top-comp` clears). */
  onDismissEnd?: () => void;
}

export interface KeyboardPinnedScrollHandle {
  /** Pass to `useSmoothKeyboard`'s `onTransitionStart`. */
  handleKeyboardStart: (targetHeight: number) => void;
  /** Pass to `useSmoothKeyboard`'s `onTransitionEnd`. */
  handleKeyboardEnd: (settledHeight: number) => void;
  /** Call on every keyboard height tick (0 React re-renders). */
  syncTrackTransform: (keyboardHeight: number) => void;
  /** Reset all FLIP state when unmounting/closing the containing view. */
  reset: () => void;
  /** Current `--kb-top-comp` px value (for sticky header offset math). */
  getTopComp: () => number;
  /** Current `--kb-bottom-comp` px value. */
  getBottomComp: () => number;
  /** True while a keyboard inset or close transition is active. */
  hasActiveInset: () => boolean;
  /** Timestamp (`performance.now()`) of the most recent keyboard dismiss start. */
  getLastDismissAt: () => number;
}

/**
 * Headless symmetric transform-free-at-rest FLIP lockstep for any scrollable
 * list/stream pinned above a keyboard-docked bar:
 *
 * - During open/close animations (and interactive drag scrubs): swaps real
 *   `--kb-bottom-comp` into `--kb-top-comp` and drives `trackRef.style.transform`
 *   on the GPU in 0.0 px lockstep with the docked bar.
 * - At rest (BOTH open AND closed): clears `trackRef.style.transform` and
 *   `willChange` so native scrollbars, hitboxes, and 120Hz scrolling stay
 *   completely untouched, while `--kb-bottom-comp` holds the real keyboard inset.
 * - Immune to browser `scrollTop` clamping double-subtraction and idempotent
 *   across interactive drag-to-close commits.
 */
export function useKeyboardPinnedScroll({
  scrollerRef,
  trackRef,
  computeDockLift,
  getKeyboardHeight,
  onScrollTopAdjusted,
  onDismissStart,
  onDismissEnd,
}: KeyboardPinnedScrollOptions): KeyboardPinnedScrollHandle {
  const topCompRef = useRef(0);
  const bottomCompRef = useRef(0);
  const closeExcessRef = useRef(0);
  const closingInProgressRef = useRef(false);
  const lastDismissAtRef = useRef(0);
  const callbacksRef = useRef({
    computeDockLift,
    getKeyboardHeight,
    onScrollTopAdjusted,
    onDismissStart,
    onDismissEnd,
  });
  useLayoutEffect(() => {
  callbacksRef.current = {
    computeDockLift,
    getKeyboardHeight,
    onScrollTopAdjusted,
    onDismissStart,
    onDismissEnd,
  };
  });

  const applyTrackY = useCallback(
    (y: number) => {
      const track = trackRef.current;
      if (!track) return;
      if (Math.abs(y) < 0.05) {
        track.style.transform = "";
        track.style.willChange = "";
      } else {
        track.style.willChange = "transform";
        track.style.transform = `translate3d(0, ${y}px, 0)`;
      }
    },
    [trackRef],
  );

  const computeStreamY = useCallback((keyboardHeight: number) => {
    if (bottomCompRef.current > 0) return 0;
    const lift = callbacksRef.current.computeDockLift(keyboardHeight);
    return -Math.max(0, lift - closeExcessRef.current);
  }, []);

  const syncTrackTransform = useCallback(
    (keyboardHeight: number) => {
      applyTrackY(computeStreamY(keyboardHeight));
    },
    [applyTrackY, computeStreamY],
  );

  const handleKeyboardStart = useCallback(
    (targetHeight: number) => {
      const el = scrollerRef.current;
      if (!el) return;

      if (targetHeight > 0) {
        closingInProgressRef.current = false;
        const targetLift = callbacksRef.current.computeDockLift(targetHeight);
        closeExcessRef.current = 0;

        if (bottomCompRef.current > 0) {
          const prev = bottomCompRef.current;
          bottomCompRef.current = 0;
          topCompRef.current = prev;
          el.style.setProperty("--kb-bottom-comp", "0px");
          el.style.setProperty("--kb-top-comp", `${prev}px`);
        }

        if (Math.abs(targetLift - topCompRef.current) > 0.5) {
          const prevScrollTop = el.scrollTop;
          const prevScrollHeight = el.scrollHeight;
          topCompRef.current = targetLift;
          el.style.setProperty("--kb-top-comp", `${targetLift}px`);
          const delta = el.scrollHeight - prevScrollHeight;
          if (delta !== 0) {
            el.scrollTop = Math.max(0, prevScrollTop + delta);
            callbacksRef.current.onScrollTopAdjusted?.(delta);
          }
        }
        applyTrackY(computeStreamY(callbacksRef.current.getKeyboardHeight()));
        return;
      }

      const hadActiveKeyboard =
        callbacksRef.current.getKeyboardHeight() > 0.5 ||
        topCompRef.current > 0 ||
        bottomCompRef.current > 0;
      if (!hadActiveKeyboard) {
        applyTrackY(0);
        return;
      }

      lastDismissAtRef.current = performance.now();
      callbacksRef.current.onDismissStart?.();
      if (closingInProgressRef.current) {
        applyTrackY(computeStreamY(callbacksRef.current.getKeyboardHeight()));
        return;
      }
      closingInProgressRef.current = true;
      // Cancel any in-flight `behavior: "smooth"` scroll so WebKit cannot
      // overwrite `scrollTop` mid-close.
      el.scrollTo({ top: el.scrollTop, behavior: "instant" });

      if (bottomCompRef.current > 0) {
        const prev = bottomCompRef.current;
        bottomCompRef.current = 0;
        topCompRef.current = prev;
        el.style.setProperty("--kb-bottom-comp", "0px");
        el.style.setProperty("--kb-top-comp", `${prev}px`);
      }

      if (topCompRef.current > 0) {
        const baseScrollHeight = el.scrollHeight - topCompRef.current;
        const overflows = baseScrollHeight > el.clientHeight + 1;
        if (overflows && el.scrollTop < topCompRef.current) {
          const liftNow = callbacksRef.current.computeDockLift(
            callbacksRef.current.getKeyboardHeight(),
          );
          const nextTopComp = el.scrollTop;
          const removed = topCompRef.current - nextTopComp;
          topCompRef.current = nextTopComp;
          el.style.setProperty("--kb-top-comp", `${nextTopComp}px`);
          closeExcessRef.current = Math.max(
            0,
            liftNow - Math.max(0, liftNow - removed),
          );
        } else {
          closeExcessRef.current = 0;
        }
      }
      applyTrackY(computeStreamY(callbacksRef.current.getKeyboardHeight()));
    },
    [scrollerRef, applyTrackY, computeStreamY],
  );

  const handleKeyboardEnd = useCallback(
    (settledHeight: number) => {
      const el = scrollerRef.current;
      closingInProgressRef.current = false;
      if (settledHeight > 0) {
        if (el && topCompRef.current > 0) {
          const settledLift =
            callbacksRef.current.computeDockLift(settledHeight);
          topCompRef.current = 0;
          bottomCompRef.current = settledLift;
          closeExcessRef.current = 0;
          el.style.setProperty("--kb-top-comp", "0px");
          el.style.setProperty("--kb-bottom-comp", `${settledLift}px`);
          applyTrackY(0);
        }
        return;
      }

      closeExcessRef.current = 0;
      if (el && bottomCompRef.current > 0) {
        bottomCompRef.current = 0;
        el.style.setProperty("--kb-bottom-comp", "0px");
      }
      if (!el || topCompRef.current <= 0) {
        applyTrackY(0);
      } else {
        const prevScrollTop = el.scrollTop;
        const prevScrollHeight = el.scrollHeight;
        topCompRef.current = 0;
        el.style.setProperty("--kb-top-comp", "0px");
        const delta = prevScrollHeight - el.scrollHeight;
        if (delta > 0) {
          el.scrollTop = Math.max(0, prevScrollTop - delta);
          callbacksRef.current.onScrollTopAdjusted?.(-delta);
        }
        applyTrackY(0);
      }
      callbacksRef.current.onDismissEnd?.();
    },
    [scrollerRef, applyTrackY],
  );

  const reset = useCallback(() => {
    topCompRef.current = 0;
    bottomCompRef.current = 0;
    closeExcessRef.current = 0;
    closingInProgressRef.current = false;
    const el = scrollerRef.current;
    if (el) {
      el.style.setProperty("--kb-top-comp", "0px");
      el.style.setProperty("--kb-bottom-comp", "0px");
    }
    applyTrackY(0);
  }, [scrollerRef, applyTrackY]);

  const getTopComp = useCallback(() => topCompRef.current, []);
  const getBottomComp = useCallback(() => bottomCompRef.current, []);
  const hasActiveInset = useCallback(
    () =>
      callbacksRef.current.getKeyboardHeight() > 0.5 ||
      topCompRef.current > 0 ||
      bottomCompRef.current > 0,
    [],
  );
  const getLastDismissAt = useCallback(() => lastDismissAtRef.current, []);

  return useMemo(
    () => ({
      handleKeyboardStart,
      handleKeyboardEnd,
      syncTrackTransform,
      reset,
      getTopComp,
      getBottomComp,
      hasActiveInset,
      getLastDismissAt,
    }),
    [
      handleKeyboardStart,
      handleKeyboardEnd,
      syncTrackTransform,
      reset,
      getTopComp,
      getBottomComp,
      hasActiveInset,
      getLastDismissAt,
    ],
  );
}

export interface InteractiveKeyboardDismissOptions {
  /** Only active while keyboard is open. */
  enabled: boolean;
  /** True on real mobile web where browser owns native keyboard dismissal. */
  nativeKeyboard: boolean;
  /** Reference height for simulated scrubbing (e.g. FauxKeyboard height). */
  keyboardHeight: number;
  /** Optional scrollable input inside the bar; dragging down while scrolled yields to text scroll. */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  getHeight: () => number;
  setHeight: (next: number) => void;
  stopAnimation: () => void;
  onScrubStart?: () => void;
  onDismiss: (velocity?: number) => void;
  onSnapBack: (targetHeight: number, velocity?: number) => void;
}

/**
 * Headless downward-drag gesture on a keyboard-docked bar (UIKit
 * `UIScrollViewKeyboardDismissModeInteractive`) that scrubs the keyboard and
 * pinned content 1:1 under the finger, yielding when scrolling inside a tall
 * multiline `<textarea>`.
 */
export function useInteractiveKeyboardDismiss({
  enabled,
  nativeKeyboard,
  keyboardHeight,
  inputRef,
  getHeight,
  setHeight,
  stopAnimation,
  onScrubStart,
  onDismiss,
  onSnapBack,
}: InteractiveKeyboardDismissOptions) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    scrubbing: boolean;
    startKbY: number;
  } | null>(null);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled) return;
      const input = inputRef?.current;
      if (
        input &&
        event.target === input &&
        input.scrollHeight > input.clientHeight + 1 &&
        input.scrollTop > 0
      ) {
        return;
      }
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastY: event.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        scrubbing: false,
        startKbY: getHeight(),
      };
    },
    [enabled, inputRef, getHeight],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      state.velocityY = ((event.clientY - state.lastY) / dt) * 1000;
      state.lastY = event.clientY;
      state.lastTime = now;

      if (!state.scrubbing) {
        if (dy > 10 && dy > Math.abs(dx) * 1.2) {
          state.scrubbing = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          if (nativeKeyboard) {
            dragRef.current = null;
            onDismiss();
            return;
          }
          stopAnimation();
          onScrubStart?.();
        } else {
          return;
        }
      }

      const nextKb = Math.max(
        0,
        Math.min(keyboardHeight, state.startKbY - (dy - 10)),
      );
      setHeight(nextKb);
    },
    [
      nativeKeyboard,
      keyboardHeight,
      stopAnimation,
      onScrubStart,
      onDismiss,
      setHeight,
    ],
  );

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      dragRef.current = null;
      if (!state.scrubbing) return;
      const current = getHeight();
      const shouldClose =
        current < keyboardHeight * 0.72 || state.velocityY > 420;
      if (shouldClose) {
        onDismiss(-state.velocityY);
      } else {
        onSnapBack(keyboardHeight, -state.velocityY);
      }
    },
    [getHeight, keyboardHeight, onDismiss, onSnapBack],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: finishDrag,
    onPointerCancel: finishDrag,
  };
}
