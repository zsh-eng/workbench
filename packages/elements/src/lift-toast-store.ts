import type { ComponentType, ReactNode } from "react";
export type LiftToastIcon = ComponentType<{ className?: string }>;

/*
 * Reader's toast, after Telegram's undo bar (UndoOverlayControllerNode): a
 * dark pill above the bottom edge. It says what happened, and can offer one
 * action, or Undo with the seconds left. The app shows one through
 * `toast` (lib/toast.ts) or `showUndoToast`; a lift menu's action calls
 * `showLiftToast` itself.
 *
 * - In: opacity over 0.3 s, and from 96% of its size on Telegram's spring.
 * - Out: opacity over 0.25 s, back to 96%.
 * - A toast that takes another's place rises from under the screen in
 *   0.35 s while the old one shrinks to a tenth and fades in 0.3 s.
 * - A toast with an `id` keeps its identity: shown again, it changes in
 *   place, and only its words and its mark come in anew.
 *
 * Only opacity and transform change, through the Web Animations API.
 */

export interface LiftToastOptions {
  /** One subject keeps one toast: shown again with its id, it changes in place. */
  id?: string;
  /** A first line in bold: what happened. The message is then what to do. */
  title?: ReactNode;
  message: ReactNode;
  icon?: LiftToastIcon;
  tone?: "default" | "error";
  /** Milliseconds on screen. Telegram shows a plain notice for three seconds. */
  duration?: number;
  /** One thing to do about it. Choosing it closes the toast. */
  action?: { label: string; onSelect: () => void; destructive?: boolean };
  /**
   * Undo, with the seconds left in the icon's place. The change is saved
   * already: the countdown ends the offer, not the change. The toast stays
   * after Undo, for the code that showed it to change in place (`update`)
   * once the change is taken back.
   */
  undo?: {
    onUndo: () => void;
    /** The offer ended: the time ran out, or the toast went. */
    onEnd?: () => void;
    seconds?: number;
    label?: string;
  };
}

/** A toast on screen, for the code that showed it. */
export interface LiftToast {
  /** Whether it is still on screen and not on its way out. */
  readonly showing: boolean;
  /** Changes it in place: new words, a new mark, a new countdown. */
  update: (next: Partial<LiftToastOptions>) => void;
  dismiss: () => void;
}

export type Shown = {
  key: number;
  options: LiftToastOptions;
  /** Counts the changes in place. */
  revision: number;
  /** It arrived while another toast was on screen. */
  replaces: boolean;
  /** Why it is going: its time ran out, or a new toast took its place. */
  leaving: false | "dismissed" | "replaced";
};

let toasts: readonly Shown[] = [];
const listeners = new Set<() => void>();
let keys = 0;

function set(next: readonly Shown[]) {
  toasts = next;
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const live = (key: number) => toasts.find((toast) => toast.key === key && !toast.leaving);

/** Sends toasts on their way. An Undo offer still open ends here. */
export function leave(which: (toast: Shown) => boolean, how: "dismissed" | "replaced") {
  const going = toasts.filter((toast) => !toast.leaving && which(toast));
  if (going.length === 0) return;
  set(toasts.map((toast) => (going.includes(toast) ? { ...toast, leaving: how } : toast)));
  for (const toast of going) {
    toast.options.undo?.onEnd?.();
  }
}

function change(key: number, next: Partial<LiftToastOptions>) {
  if (!live(key)) return;
  set(
    toasts.map((toast) =>
      toast.key === key
        ? {
            ...toast,
            options: { ...toast.options, ...next },
            revision: toast.revision + 1,
          }
        : toast,
    ),
  );
}

/**
 * Shows a toast at the bottom edge. Called from a lift menu's action, it
 * starts in the frame in which the menu starts to close. A new toast takes
 * the place of the one on screen, unless it has that toast's `id`: then
 * that toast changes in place.
 */
export function showLiftToast(options: LiftToastOptions): LiftToast {
  const same = options.id
    ? toasts.find((toast) => !toast.leaving && toast.options.id === options.id)
    : undefined;
  const key = same ? same.key : ++keys;
  if (same) {
    // The whole toast is new, not a patch: what the last one had goes.
    set(
      toasts.map((toast) =>
        toast === same ? { ...toast, options, revision: toast.revision + 1 } : toast,
      ),
    );
  } else {
    const replaces = toasts.some((toast) => !toast.leaving);
    leave(() => true, "replaced");
    set([...toasts, { key, options, revision: 0, replaces, leaving: false }]);
  }
  return {
    get showing() {
      return live(key) !== undefined;
    },
    update: (next) => change(key, next),
    dismiss: () => leave((toast) => toast.key === key, "dismissed"),
  };
}

/** Sends away the toast shown with this id, or every toast. */
export function dismissLiftToast(id?: string) {
  leave((toast) => id === undefined || toast.options.id === id, "dismissed");
}

export const snapshot = () => toasts;
export const hasLiftToast = () => toasts.length > 0;
export const hasLiveLiftToast = () => toasts.some((t) => !t.leaving);
export function remove(key: number) {
  set(toasts.filter((t) => t.key !== key));
}

/** A single deadline in visible, unfocused time. No per-frame work. */
export function visibleDeadline(
  ms: number,
  done: () => void,
  clock: Pick<Performance, "now"> = performance,
) {
  let remaining = ms;
  let start = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  function pause() {
    if (timer === undefined) return;
    ++generation;
    clearTimeout(timer);
    timer = undefined;
    remaining = Math.max(0, remaining - (clock.now() - start));
  }
  function resume() {
    if (timer !== undefined) return;
    start = clock.now();
    const token = ++generation;
    timer = setTimeout(() => {
      if (token === generation) done();
    }, remaining);
  }
  return { pause, resume };
}
