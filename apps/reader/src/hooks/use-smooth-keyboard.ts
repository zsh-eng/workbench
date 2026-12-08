import {
  animate,
  useMotionValue,
  type AnimationPlaybackControls,
  type MotionValue,
} from "motion/react";
import { useCallback, useEffect, useRef } from "react";

/**
 * Critically damped spring matching Apple UIKit's keyboard animation feel
 * (UIKeyboardAnimationCurve = 7, time-scaled to ~0.35–0.40s settle, zero bounce,
 * ζ = 43 / (2 * sqrt(460)) ≈ 1.002).
 */
export const UIKIT_KEYBOARD_SPRING = {
  type: "spring" as const,
  mass: 1,
  stiffness: 460,
  damping: 43,
  restDelta: 0.25,
  restSpeed: 0.5,
};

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

const lastMeasuredByOrientation = new Map<string, number>();

export interface SmoothKeyboardOptions {
  /** Container owning the text field(s) to track. */
  container: HTMLElement | null;
  /**
   * When true (e.g., framed desktop prototype using FauxKeyboard), bypasses
   * `window.visualViewport` and lets the caller drive open/close directly via
   * `animateTo(height)` or interactive `kbY.set(...)`.
   */
  simulated?: boolean;
  /** Honors prefers-reduced-motion. */
  reducedMotion?: boolean;
  /** Called right before the keyboard begins animating toward open or close. */
  onTransitionStart?: (targetHeight: number) => void;
  /** Called once the keyboard motion settles at its target height. */
  onTransitionEnd?: (settledHeight: number) => void;
}

export interface SmoothKeyboardHandle {
  /** Live keyboard height in CSS pixels (0 = closed, >0 = open). */
  kbY: MotionValue<number>;
  /** Animate `kbY` toward `target` on the UIKit keyboard spring. */
  animateTo: (target: number, velocity?: number) => void;
  /** Cancel any running spring (e.g., when interactive drag starts). */
  stop: () => void;
}

/**
 * Smooth keyboard height tracker for mobile web (iOS Safari / PWA & Android Chrome):
 *
 * - **iOS Safari / WKWebView**: `visualViewport.resize` fires late (often 250–350ms
 *   after dismissal starts) and in a single discrete jump. We listen to `focusout`
 *   (which fires at t=0ms when UIKit starts hiding the keyboard) and immediately
 *   launch the critically damped UIKit spring to 0, preventing the "hang then
 *   teleport" glitch. On `focusin`, if a keyboard height is cached for this
 *   orientation, we pre-start the open spring and seamlessly retarget (preserving
 *   velocity) when `visualViewport.resize` or `visualViewport.scroll` reports the
 *   exact measured height.
 * - **Safari visual-pan compensation**: resets `window.scrollTo(0, 0)` before
 *   reading `viewport.offsetTop`, caches the full `layoutHeight - viewport.height`
 *   keyboard height even when Safari pans, re-reads on `visualViewport.scroll`,
 *   and writes any remaining pan to `--vv-offset-top` on `container`.
 * - **Android Chrome**: detects true per-frame resize streams (>=3 rapid ticks
 *   <40ms apart with intermediate values) and switches automatically to 1:1 direct
 *   tracking (`kbY.set(inset)`) without double-easing.
 */
export function useSmoothKeyboard({
  container,
  simulated = false,
  reducedMotion = false,
  onTransitionStart,
  onTransitionEnd,
}: SmoothKeyboardOptions): SmoothKeyboardHandle {
  const kbY = useMotionValue(0);
  const animRef = useRef<AnimationPlaybackControls | null>(null);
  const targetRef = useRef(0);
  const lastResizeTimeRef = useRef(0);
  const lastResizeValueRef = useRef(0);
  const rapidStreakRef = useRef(0);
  const callbacksRef = useRef({ onTransitionStart, onTransitionEnd });
  callbacksRef.current = { onTransitionStart, onTransitionEnd };

  const stop = useCallback(() => {
    animRef.current?.stop();
    animRef.current = null;
  }, []);

  const animateTo = useCallback(
    (target: number, velocity?: number) => {
      const clamped = Math.max(0, Math.round(target));
      const prevTarget = targetRef.current;
      targetRef.current = clamped;

      if (clamped !== prevTarget || Math.abs(kbY.get() - clamped) > 0.5) {
        callbacksRef.current.onTransitionStart?.(clamped);
      }

      animRef.current?.stop();

      if (reducedMotion || Math.abs(kbY.get() - clamped) < 0.5) {
        kbY.set(clamped);
        callbacksRef.current.onTransitionEnd?.(clamped);
        return;
      }

      animRef.current = animate(kbY, clamped, {
        ...UIKIT_KEYBOARD_SPRING,
        velocity: velocity ?? kbY.getVelocity(),
        onComplete: () => {
          animRef.current = null;
          callbacksRef.current.onTransitionEnd?.(clamped);
        },
      });
    },
    [kbY, reducedMotion],
  );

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

      // Try to clear Safari's visual pan first so offsetTop returns to 0.
      if (viewport.offsetTop > 0 && activeInside) {
        window.scrollTo(0, 0);
      }

      const remainingPan = activeInside
        ? Math.max(0, Math.round(viewport.offsetTop))
        : 0;
      container.style.setProperty("--vv-offset-top", `${remainingPan}px`);

      const layoutHeight =
        document.documentElement.clientHeight || window.innerHeight;
      const rawKeyboardHeight = Math.max(
        0,
        Math.round(layoutHeight - viewport.height),
      );
      const effectiveInset = Math.max(
        0,
        Math.round(layoutHeight - viewport.height - viewport.offsetTop),
      );

      if (rawKeyboardHeight >= 100) {
        lastMeasuredByOrientation.set(orientationKey(), rawKeyboardHeight);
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

        // Require >=3 consecutive rapid intermediate ticks to avoid false-positives
        // on iOS Safari's 2-step accessory-bar + keyboard jump.
        if (rapidStreakRef.current >= 3 && activeInside) {
          stop();
          if (targetRef.current !== effectiveInset) {
            callbacksRef.current.onTransitionStart?.(effectiveInset);
            targetRef.current = effectiveInset;
          }
          kbY.set(effectiveInset);
          return;
        }
      }

      animateTo(activeInside ? effectiveInset : 0);
    };

    const handleVisualResize = () => readViewport(true);
    const handleViewportScroll = () => readViewport(false);

    const handleFocusIn = (event: FocusEvent) => {
      cancelAnimationFrame(focusOutFrame);
      if (!isTextField(event.target as Element | null)) return;
      const cached = lastMeasuredByOrientation.get(orientationKey());
      const layoutHeight =
        document.documentElement.clientHeight || window.innerHeight;
      const live = Math.max(
        0,
        Math.round(layoutHeight - viewport.height - viewport.offsetTop),
      );
      const predicted = live > 0 ? live : (cached ?? 0);
      if (predicted > 0) {
        animateTo(predicted);
      }
    };

    const handleFocusOut = () => {
      cancelAnimationFrame(focusOutFrame);
      // Wait 1 frame so focus moving between two inputs inside `container`
      // does not flash a keyboard close.
      focusOutFrame = requestAnimationFrame(() => {
        const stillTyping =
          container.contains(document.activeElement) &&
          isTextField(document.activeElement);
        if (!stillTyping) {
          container.style.setProperty("--vv-offset-top", "0px");
          // Predictive close at t=0ms on iOS Safari — glides down with UIKit
          // instead of waiting 250-350ms for visualViewport.resize.
          animateTo(0);
        }
      });
    };

    viewport.addEventListener("resize", handleVisualResize);
    viewport.addEventListener("scroll", handleViewportScroll);
    container.addEventListener("focusin", handleFocusIn);
    container.addEventListener("focusout", handleFocusOut);

    return () => {
      cancelAnimationFrame(focusOutFrame);
      stop();
      container.style.removeProperty("--vv-offset-top");
      viewport.removeEventListener("resize", handleVisualResize);
      viewport.removeEventListener("scroll", handleViewportScroll);
      container.removeEventListener("focusin", handleFocusIn);
      container.removeEventListener("focusout", handleFocusOut);
    };
  }, [simulated, container, kbY, animateTo, stop]);

  return { kbY, animateTo, stop };
}
