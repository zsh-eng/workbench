import {
  useSmoothKeyboard as useElementsSmoothKeyboard,
  type SmoothKeyboardOptions,
} from "@workbench/elements/keyboard";
import { SPRINGS, springTransition } from "@workbench/elements/spring";
import { useMotionValue, type MotionValue } from "motion/react";
import { useEffect, useMemo } from "react";

export const UIKIT_KEYBOARD_SPRING = springTransition(SPRINGS.keyboard);

export type { SmoothKeyboardOptions };

export interface SmoothKeyboardHandle {
  /** Live keyboard height as a Framer MotionValue (0 = closed, >0 = open). */
  kbY: MotionValue<number>;
  /** Animate `kbY` toward `target` on the UIKit keyboard spring. */
  animateTo: (target: number, velocity?: number, catchUp?: boolean) => void;
  /** Cancel any running spring (e.g., when interactive drag starts). */
  stop: () => void;
  /** Imperatively set height (e.g., during interactive drag scrub). */
  setHeight: (height: number) => void;
  /** Read current keyboard height synchronously. */
  getHeight: () => number;
}

/**
 * Reader adapter for `@workbench/elements/keyboard`'s headless
 * `useSmoothKeyboard`, exposing a live Framer `MotionValue<number>` for
 * declarative `style={{ y }}` bindings while keeping zero Framer dependency
 * inside `@workbench/elements`.
 */
export function useSmoothKeyboard(
  options: SmoothKeyboardOptions,
): SmoothKeyboardHandle {
  const kbY = useMotionValue(0);
  const { subscribe, animateTo, stop, setHeight, getHeight } =
    useElementsSmoothKeyboard({
      storageKeyPrefix: "reader:smooth-kb-height:",
      ...options,
    });

  useEffect(() => {
    return subscribe((height) => {
      kbY.set(height);
    });
  }, [subscribe, kbY]);

  return useMemo(
    () => ({
      kbY,
      animateTo,
      stop,
      setHeight,
      getHeight,
    }),
    [kbY, animateTo, stop, setHeight, getHeight],
  );
}
