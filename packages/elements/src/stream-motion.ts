import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { settleTime, springCurve, springDisplacement, SPRINGS } from "./spring";

export interface MessageSendOrigin {
  /** Composer pill/input bounding rect in viewport coordinates at send time. */
  rect: {
    left: number;
    top: number;
    width: number;
    height: number;
    bottom: number;
  };
  /** True when replying to a highlight or note (uses subtler scale dip). */
  isReply?: boolean;
}

/**
 * Telegram-inspired outgoing message flight (`ChatMessageTransitionNode.swift`):
 *
 * Launches a newly mounted message bubble directly out of the composer's rect:
 * - **Horizontal axis** (`SPRINGS.sendHorizontal`, ζ = 1.0): settles twice as
 *   fast as vertical so the bubble snaps cleanly into its lane without passing
 *   the trailing edge.
 * - **Vertical axis** (`SPRINGS.sendVertical`, ζ ≈ 0.75): rises smoothly out of
 *   the composer with a ~3% organic lift overshoot.
 * - **Subtle squash-and-pop**: dips to `0.92` during takeoff and pops cleanly
 *   to `1.0` as it lands in the stream.
 * - **Scale-aware**: automatically normalizes viewport rects when rendered
 *   inside a CSS-scaled preview container (`FitScale`).
 */
export function animateMessageSend(
  element: HTMLElement,
  origin: MessageSendOrigin | null,
  options: { reducedMotion?: boolean; parentOffsetY?: number } = {},
): Animation | null {
  if (options.reducedMotion || typeof element.animate !== "function") {
    return null;
  }

  if (!origin) {
    return element.animate(
      [
        { opacity: 0, transform: "translate3d(0, 14px, 0) scale(0.95)" },
        { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
      ],
      { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }

  const target = element.getBoundingClientRect();
  const scaleX = element.offsetWidth > 0 ? target.width / element.offsetWidth : 1;
  const scaleY = element.offsetHeight > 0 ? target.height / element.offsetHeight : 1;

  // Clamp travel distance so sending while scrolled far up still feels tight,
  // subtracting `parentOffsetY` when `animateStreamInsert` lifts the list too.
  const parentOffsetY = options.parentOffsetY ?? 0;
  const rawDx = (origin.rect.left - target.left) / (scaleX || 1);
  const rawDy = (origin.rect.bottom - target.bottom) / (scaleY || 1) - parentOffsetY;
  const dx = Math.max(-180, Math.min(180, rawDx));
  const dy = Math.max(-80, Math.min(220, rawDy));

  const verticalSec = Math.max(
    0.34,
    Math.min(
      0.46,
      settleTime(SPRINGS.sendVertical, Math.max(40, Math.abs(dy + parentOffsetY)), {
        threshold: 0.4,
      }),
    ),
  );
  // Telegram's horizontal spring settles 2x faster than vertical.
  const horizontalSec = verticalSec * 0.5;
  const steps = Math.max(24, Math.ceil(verticalSec * 90));
  const dipDepth = origin.isReply ? 0.05 : 0.08;

  const keyframes: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = i / steps;
    const t = p * verticalSec;
    const yDisp = i === steps ? 0 : springDisplacement(SPRINGS.sendVertical, t);
    const xT = Math.min(t, horizontalSec);
    const xDisp =
      i === steps || t >= horizontalSec
        ? 0
        : springDisplacement(SPRINGS.sendHorizontal, xT * (verticalSec / horizontalSec));

    const curX = dx * xDisp;
    const curY = dy * yDisp;

    // Subtle Telegram squash-and-pop: starts near 0.94, dips gently around p=0.22,
    // and blooms cleanly to 1.0 by p=0.78.
    let scale = 1;
    if (p < 0.25) {
      const u = p / 0.25;
      scale = 0.95 - dipDepth * Math.sin(u * Math.PI * 0.5);
    } else if (p < 0.82) {
      const u = (p - 0.25) / 0.57;
      const eased = 1 - (1 - u) * (1 - u);
      scale = 0.95 - dipDepth + (1 - (0.95 - dipDepth)) * eased;
    }

    const opacity = p < 0.22 ? 0.25 + (p / 0.22) * 0.75 : 1;
    keyframes.push({
      offset: p,
      opacity: +opacity.toFixed(3),
      transform: `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`,
    });
  }

  return element.animate(keyframes, {
    duration: Math.round(verticalSec * 1000),
    easing: "linear",
  });
}

/**
 * Gently lifts existing siblings above a newly inserted bottom message on the
 * same vertical spring curve (`SPRINGS.sendVertical`) so the conversation rises
 * organically as the outgoing bubble launches out of the composer.
 */
export function animateStreamInsert(
  listElement: HTMLElement | null,
  insertedHeightPx: number,
  options: { reducedMotion?: boolean } = {},
): Animation | null {
  if (
    !listElement ||
    options.reducedMotion ||
    insertedHeightPx <= 2 ||
    typeof listElement.animate !== "function"
  ) {
    return null;
  }
  const dy = Math.min(200, insertedHeightPx);
  const verticalSec = Math.max(
    0.32,
    Math.min(0.44, settleTime(SPRINGS.sendVertical, dy, { threshold: 0.4 })),
  );
  const steps = Math.max(20, Math.ceil(verticalSec * 75));
  const keyframes: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = i / steps;
    const disp = i === steps ? 0 : springDisplacement(SPRINGS.sendVertical, p * verticalSec);
    keyframes.push({
      offset: p,
      transform: `translate3d(0, ${(dy * disp).toFixed(2)}px, 0)`,
    });
  }
  return listElement.animate(keyframes, {
    duration: Math.round(verticalSec * 1000),
    easing: "linear",
  });
}

export interface StickyHeaderItem {
  sectionKey: string;
  label: string;
  top: number;
}

export interface StickyHeaderOptions {
  /** Scroll container (`overflow-y: auto`). */
  scrollerRef: RefObject<HTMLElement | null>;
  /** Direct-flow container holding `[data-inline-header]` elements. */
  listContainerRef: RefObject<HTMLElement | null>;
  /** Floating pill wrapper (receives imperative `opacity` and `transform`). */
  wrapRef: RefObject<HTMLElement | null>;
  /** Floating pill text element (receives imperative `textContent`). */
  textRef: RefObject<HTMLElement | null>;
  /** True while the view is mounted and ready to measure headers. */
  active: boolean;
  /** Disable direct-flow DOM caching when an external virtualizer drives headers. */
  virtualized?: boolean;
  /** Returns current `--kb-top-comp` px offset to subtract from `scrollTop`. */
  getTopComp?: () => number;
  /** Optional custom resolver when `virtualized` is true. */
  resolveVirtualized?: (stickyTrackY: number) => {
    label: string;
    inlineHeaderVisible: boolean;
    nextHeaderY: number | null;
  } | null;
  /** Idle fade-out delay in ms (Telegram uses ~1100ms). */
  idleFadeMs?: number;
  /** Dependency list that invalidates cached inline header offsets (e.g., rows, width). */
  deps: readonly unknown[];
}

/**
 * Headless Telegram-style sticky-fading Date / Chapter floating header
 * (`ChatMessageDateHeader.swift`):
 *
 * - Caches `[data-inline-header]` `offsetTop` positions via `ResizeObserver`
 *   so scroll ticks perform **0 DOM layout reads** and **0 React re-renders**.
 * - Binary-searches cached headers in `O(log H)`, pushes smoothly upward on
 *   collision with the next inline section pill, and fades out after idle.
 */
export function useStickyHeader({
  scrollerRef,
  listContainerRef,
  wrapRef,
  textRef,
  active,
  virtualized = false,
  getTopComp,
  resolveVirtualized,
  idleFadeMs = 1100,
  deps,
}: StickyHeaderOptions) {
  const cachedHeadersRef = useRef<StickyHeaderItem[]>([]);
  const flashingRef = useRef(false);
  const idleTimerRef = useRef<number>(0);
  const callbacksRef = useRef({ getTopComp, resolveVirtualized, virtualized });
  useLayoutEffect(() => {
    callbacksRef.current = { getTopComp, resolveVirtualized, virtualized };
  });

  useLayoutEffect(() => {
    if (!active || virtualized) {
      cachedHeadersRef.current = [];
      return;
    }
    const container = listContainerRef.current;
    if (!container) return;
    const capture = () => {
      const nodes = container.querySelectorAll<HTMLElement>("[data-inline-header]");
      const next: StickyHeaderItem[] = [];
      for (const node of nodes) {
        next.push({
          sectionKey: node.dataset.inlineHeader ?? "",
          label: node.dataset.inlineHeaderLabel ?? "",
          top: node.offsetTop,
        });
      }
      cachedHeadersRef.current = next;
    };
    capture();
    const observer = new ResizeObserver(capture);
    observer.observe(container);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, virtualized, listContainerRef, ...deps]);

  useEffect(() => () => window.clearTimeout(idleTimerRef.current), []);

  const hide = useCallback(() => {
    flashingRef.current = false;
    window.clearTimeout(idleTimerRef.current);
    const wrap = wrapRef.current;
    if (wrap) {
      wrap.style.transition = "opacity 120ms ease-out";
      wrap.style.opacity = "0";
    }
  }, [wrapRef]);

  const resetInstant = useCallback(() => {
    flashingRef.current = false;
    window.clearTimeout(idleTimerRef.current);
    const wrap = wrapRef.current;
    if (wrap) {
      wrap.style.opacity = "0";
      wrap.style.transform = "";
    }
  }, [wrapRef]);

  const sync = useCallback(
    (markScrolling: boolean) => {
      const el = scrollerRef.current;
      const wrap = wrapRef.current;
      const textEl = textRef.current;
      if (!el || !wrap || !textEl) return;

      if (markScrolling) {
        flashingRef.current = true;
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = window.setTimeout(() => {
          flashingRef.current = false;
          const node = wrapRef.current;
          if (node) {
            node.style.transition = "opacity 380ms ease-in";
            node.style.opacity = "0";
          }
        }, idleFadeMs);
      }

      const topComp = callbacksRef.current.getTopComp?.() ?? 0;
      const scrollTop = el.scrollTop;
      const stickyTrackY = Math.max(0, scrollTop - topComp - 6);

      let activeLabel = "";
      let inlineHeaderVisible = false;
      let nextHeaderY: number | null = null;

      if (!callbacksRef.current.virtualized) {
        const headers = cachedHeadersRef.current;
        if (headers.length === 0) {
          wrap.style.opacity = "0";
          return;
        }
        let lo = 0;
        let hi = headers.length - 1;
        let activeIdx = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (headers[mid]!.top <= stickyTrackY) {
            activeIdx = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        const current = headers[activeIdx]!;
        activeLabel = current.label;
        if (current.top >= stickyTrackY - 10) {
          inlineHeaderVisible = true;
        }
        if (activeIdx + 1 < headers.length) {
          nextHeaderY = headers[activeIdx + 1]!.top;
        }
      } else {
        const resolved = callbacksRef.current.resolveVirtualized?.(stickyTrackY);
        if (!resolved) {
          wrap.style.opacity = "0";
          return;
        }
        activeLabel = resolved.label;
        inlineHeaderVisible = resolved.inlineHeaderVisible;
        nextHeaderY = resolved.nextHeaderY;
      }

      if (scrollTop <= Math.max(4, topComp)) {
        inlineHeaderVisible = true;
      }

      if (textEl.textContent !== activeLabel) {
        textEl.textContent = activeLabel;
      }

      const pillSpan = 34;
      const pushOffset =
        nextHeaderY !== null && nextHeaderY - stickyTrackY < pillSpan
          ? nextHeaderY - stickyTrackY - pillSpan
          : 0;
      wrap.style.transform = pushOffset < -0.5 ? `translate3d(0, ${pushOffset}px, 0)` : "";

      const shouldShow = flashingRef.current && !inlineHeaderVisible;
      wrap.style.transition = shouldShow ? "opacity 220ms ease-out" : "opacity 280ms ease-in";
      wrap.style.opacity = shouldShow ? "1" : "0";
    },
    [scrollerRef, wrapRef, textRef, idleFadeMs],
  );

  return useMemo(() => ({ sync, hide, resetInstant }), [sync, hide, resetInstant]);
}

// Keep the original 77px travel to commit. A little hysteresis prevents
// threshold chatter while the user holds the row near its release point.
const ARM_PX = 77;
const DISARM_PX = 62;
const ROW_RETURN = springCurve({ response: 0.24, dampingRatio: 0.76 }, 72);

function swipeDistance(pull: number) {
  // Follow the finger before gradually resisting it. No abrupt hard stop.
  const x = Math.max(0, pull - 12);
  return (104 * x) / (104 + x);
}

function paintBadge(badge: HTMLElement, distance: number, armed: boolean, reduced: boolean) {
  const progress = Math.min(1, distance / 40);
  const scale = reduced ? 1 : 0.62 + progress * 0.38;
  const x = reduced ? 0 : (1 - progress) * 8 - Math.max(0, distance - 40) * 0.5;
  badge.toggleAttribute("data-armed", armed);
  badge.style.setProperty("transition", "");
  badge.style.setProperty("opacity", String(progress));
  badge.style.setProperty("transform", `translate(${x}px, -50%) scale(${scale})`);
}

export interface SwipeActionOptions {
  /** Element translated horizontally during the drag. */
  targetRef: RefObject<HTMLElement | null>;
  /** Optional emerging action badge driven imperatively during the drag. */
  badgeRef?: RefObject<HTMLElement | null>;
  /** Disable swiping (e.g., while deleting or keyboard is open). */
  disabled?: boolean;
  /** Only a release with the action still armed commits. */
  onTrigger: () => void;
  /** Optional haptic feedback when crossing the threshold mid-drag. */
  onThreshold?: () => void;
}

/**
 * A reversible swipe-left action. Pull back to cancel, even after the tick.
 *
 * - Imperative GPU `translate3d` (0 idle MotionValues, 0 backdrop-blur at rest).
 * - Lazily mounts the trailing badge only while `swiping === true` and smoothly
 *   retracts it on release.
 * - Yields cleanly to vertical scrolling, swipe-right navigation, and resting
 *   long-press menus (>160ms rest guard), and suppresses post-swipe `click`.
 */
export function useSwipeAction({
  targetRef,
  badgeRef,
  disabled = false,
  onTrigger,
  onThreshold,
}: SwipeActionOptions) {
  const [swiping, setSwiping] = useState(false);
  const suppressClickUntilRef = useRef(0);
  const resetTimerRef = useRef<number>(0);
  const stateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    active: boolean;
    armed: boolean;
    ticked: boolean;
    reduced: boolean;
    distance: number;
    initial: number;
  } | null>(null);
  const callbacksRef = useRef({ onTrigger, onThreshold });
  useLayoutEffect(() => {
    callbacksRef.current = { onTrigger, onThreshold };
  });
  // The first drag event may be the only one before a pause. Paint the
  // lazy badge at the current distance as soon as React attaches it.
  useLayoutEffect(() => {
    const state = stateRef.current;
    const badge = badgeRef?.current;
    if (swiping && state?.active && badge)
      paintBadge(badge, state.distance, state.armed, state.reduced);
  }, [swiping, badgeRef]);

  useEffect(() => () => window.clearTimeout(resetTimerRef.current), []);

  const onClickCapture = useCallback((event: ReactPointerEvent | React.MouseEvent) => {
    if (performance.now() < suppressClickUntilRef.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (disabled || event.button !== 0 || !event.isPrimary) return;
      stateRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: performance.now(),
        active: false,
        armed: false,
        ticked: false,
        reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        distance: 0,
        initial: 0,
      };
    },
    [disabled],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = stateRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      if (!state.active) {
        if (
          (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) ||
          dx > 8 ||
          performance.now() - state.startTime > 160
        ) {
          stateRef.current = null;
          return;
        }
        if (dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          // Pick up a returning row where it is, without counting that
          // inherited distance towards a second reply.
          if (resetTimerRef.current && targetRef.current) {
            window.clearTimeout(resetTimerRef.current);
            resetTimerRef.current = 0;
            const transform = getComputedStyle(targetRef.current).transform;
            if (transform !== "none")
              state.initial = Math.max(0, -new DOMMatrixReadOnly(transform).m41);
          }
          state.active = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          setSwiping(true);
        } else {
          return;
        }
      }
      const travel = -dx;
      const distance = swipeDistance(travel);
      state.distance =
        distance + state.initial * (1 - distance / 104) * Math.min(1, Math.max(0, travel / 12));
      state.armed = travel >= (state.armed ? DISARM_PX : ARM_PX);
      if (state.armed && !state.ticked) {
        state.ticked = true;
        callbacksRef.current.onThreshold?.();
      }
      const target = targetRef.current;
      if (target) {
        target.style.setProperty("transition", "none");
        target.style.setProperty("transform", `translate3d(${-state.distance}px, 0, 0)`);
      }
      const badge = badgeRef?.current;
      if (badge) paintBadge(badge, state.distance, state.armed, state.reduced);
    },
    [targetRef, badgeRef],
  );

  const finish = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = stateRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      stateRef.current = null;
      if (!state.active) return;
      suppressClickUntilRef.current = performance.now() + 260;
      const shouldTrigger =
        event.type === "pointerup" &&
        !disabled &&
        state.armed &&
        state.startX - event.clientX >= DISARM_PX;
      const target = targetRef.current;
      const badge = badgeRef?.current;
      if (badge) {
        badge.style.setProperty(
          "transition",
          state.reduced
            ? "none"
            : "opacity 115ms ease-out, transform 160ms cubic-bezier(0.32, 0.72, 0, 1)",
        );
        badge.style.setProperty("opacity", "0");
        if (!state.reduced)
          badge.style.setProperty("transform", "translate(6px, -50%) scale(0.64)");
      }
      if (target) {
        const easing = CSS.supports("transition-timing-function", ROW_RETURN.easing)
          ? ROW_RETURN.easing
          : "cubic-bezier(0.2, 0.85, 0.22, 1.08)";
        target.style.setProperty(
          "transition",
          state.reduced ? "none" : `transform ${ROW_RETURN.duration}ms ${easing}`,
        );
        target.style.setProperty("transform", "");
        resetTimerRef.current = window.setTimeout(
          () => {
            resetTimerRef.current = 0;
            target.style.setProperty("transition", "");
            setSwiping(false);
          },
          state.reduced ? 0 : ROW_RETURN.duration + 16,
        );
      } else {
        setSwiping(false);
      }
      if (shouldTrigger) {
        callbacksRef.current.onTrigger();
      }
    },
    [targetRef, badgeRef, disabled],
  );

  return {
    swiping,
    handlers: {
      onClickCapture,
      onPointerDown,
      onPointerMove,
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => {
        if (event.target === event.currentTarget) finish(event);
      },
    },
  };
}

export interface SwipeBackOptions {
  /** Only active while the pushed view is open. */
  enabled: boolean;
  /** Viewport width in CSS px for progress normalization. */
  width: number;
  /** CSS selector of interactive descendants that should not start a full-screen swipe. */
  ignoreSelector?: string;
  /** Called once when the swipe locks horizontally (close menus/keyboard here). */
  onLock?: () => void;
  /** Called each frame with progress in `[0, 1]` (`1` = fully open, `0` = dismissed). */
  onProgress: (progress: number) => void;
  /** Reads current progress in `[0, 1]` on release. */
  getProgress: () => number;
  /** Called when release exceeds distance (`< 0.65`) or velocity (`> 420 px/s`). */
  onDismiss: () => void;
  /** Called when release cancels back to `1`. */
  onCancel: () => void;
}

/**
 * Headless iOS / Telegram-style left-edge AND full-screen horizontal
 * swipe-right-to-pop gesture recognizer, conflict-free with vertical scrolling
 * (`touch-pan-y`), swipe-left row actions, and resting long-press menus.
 */
export function useSwipeBack({
  enabled,
  width,
  ignoreSelector = "textarea,input",
  onLock,
  onProgress,
  getProgress,
  onDismiss,
  onCancel,
}: SwipeBackOptions) {
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    lockOffsetX: number;
    lastX: number;
    lastTime: number;
    velocity: number;
  } | null>(null);
  const callbacksRef = useRef({
    onLock,
    onProgress,
    getProgress,
    onDismiss,
    onCancel,
  });
  useLayoutEffect(() => {
    callbacksRef.current = {
      onLock,
      onProgress,
      getProgress,
      onDismiss,
      onCancel,
    };
  });

  const onEdgePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      callbacksRef.current.onLock?.();
      const now = performance.now();
      dragRef.current = {
        active: true,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: now,
        lockOffsetX: 0,
        lastX: event.clientX,
        lastTime: now,
        velocity: 0,
      };
    },
    [enabled],
  );

  const onSurfacePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (ignoreSelector && target?.closest(ignoreSelector)) return;
      const now = performance.now();
      dragRef.current = {
        active: false,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: now,
        lockOffsetX: 0,
        lastX: event.clientX,
        lastTime: now,
        velocity: 0,
      };
    },
    [enabled, ignoreSelector],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const now = performance.now();
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;

      if (!state.active) {
        if (
          (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) ||
          dx < -10 ||
          now - state.startTime > 220
        ) {
          dragRef.current = null;
          return;
        }
        if (dx > 12 && dx > Math.abs(dy) * 1.35) {
          state.active = true;
          state.lockOffsetX = dx;
          event.currentTarget.setPointerCapture(event.pointerId);
          callbacksRef.current.onLock?.();
        } else {
          return;
        }
      }

      const dt = Math.max(1, now - state.lastTime);
      state.velocity = ((event.clientX - state.lastX) / dt) * 1000;
      state.lastX = event.clientX;
      state.lastTime = now;
      const travel = Math.max(0, dx - state.lockOffsetX);
      const next = Math.max(0, Math.min(1, 1 - travel / Math.max(1, width)));
      callbacksRef.current.onProgress(next);
    },
    [width],
  );

  const finish = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (!state.active) return;
    const current = callbacksRef.current.getProgress();
    if (current < 0.65 || state.velocity > 420) {
      callbacksRef.current.onDismiss();
    } else {
      callbacksRef.current.onCancel();
    }
  }, []);

  return {
    edgeHandlers: {
      onPointerDown: onEdgePointerDown,
      onPointerMove,
      onPointerUp: finish,
      onPointerCancel: finish,
    },
    surfaceHandlers: {
      onPointerDown: onSurfacePointerDown,
      onPointerMove,
      onPointerUp: finish,
      onPointerCancel: finish,
    },
  };
}
