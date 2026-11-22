import { SPRINGS } from "@workbench/elements/spring";
import { UNDO_SECONDS, UndoCountdown } from "@workbench/elements/toast";
import "@workbench/elements/toast.css";
import type { LucideIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  EASE_IN_OUT,
  EASE_OUT,
  SPRING_CURVE,
  halt,
  prefersReducedMotion,
  settled,
  springTiming,
} from "./lift-motion";
import "./lift-toast.css";

/*
 * Reader's toast, after Telegram's undo bar (UndoOverlayControllerNode): a
 * dark pill above the bottom edge. It says what happened, and can offer one
 * action, or Undo with the seconds left. The app shows one through
 * `toast` (lib/toast.ts) or `showUndoToast`; a lift menu's action calls
 * `showLiftToast` itself.
 *
 * - In: opacity over 0.3 s, and from 96% of its size on Telegram's spring.
 *   The mark in its icon's place starts 0.2 s later.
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
  icon?: LucideIcon;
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

type Shown = {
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

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const live = (key: number) =>
  toasts.find((toast) => toast.key === key && !toast.leaving);

/** Sends toasts on their way. An Undo offer still open ends here. */
function leave(
  which: (toast: Shown) => boolean,
  how: "dismissed" | "replaced",
) {
  const going = toasts.filter((toast) => !toast.leaving && which(toast));
  if (going.length === 0) return;
  set(
    toasts.map((toast) =>
      going.includes(toast) ? { ...toast, leaving: how } : toast,
    ),
  );
  for (const toast of going) toast.options.undo?.onEnd?.();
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
        toast === same
          ? { ...toast, options, revision: toast.revision + 1 }
          : toast,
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

/** Draws the toasts. One for the whole app. */
export function LiftToastHost() {
  const shown = useSyncExternalStore(subscribe, () => toasts);
  return createPortal(
    // A detent sheet makes the rest of the page inert. It leaves React
    // Aria's top layer alone, so a toast and its Undo stay usable over it.
    <div data-react-aria-top-layer="" className="contents">
      {shown.map((toast) => (
        <LiftToastView key={toast.key} toast={toast} />
      ))}
    </div>,
    document.body,
  );
}

function LiftToastView({ toast }: { toast: Shown }) {
  const ref = useRef<HTMLDivElement>(null);
  const { options, key, revision } = toast;
  const { title, message, tone = "default", action, undo } = options;
  const duration = options.duration ?? 3000;

  useLayoutEffect(() => {
    const element = ref.current!;
    const reduced = prefersReducedMotion();
    const rises = toast.replaces && !reduced;
    const moves: Animation[] = [];
    if (rises) {
      // It rises from under the screen as the old toast shrinks away. Its
      // place is its offset: a transform does not move that.
      const rise = window.innerHeight - element.offsetTop;
      element.style.opacity = "1";
      moves.push(
        element.animate(
          { transform: [`translateY(${rise}px)`, "translateY(0px)"] },
          { duration: 350, easing: SPRING_CURVE, fill: "both" },
        ),
      );
    } else {
      moves.push(
        element.animate(
          { opacity: [0, 1] },
          { duration: 300, easing: EASE_IN_OUT, fill: "both" },
        ),
      );
      // The pill's edge moves 4% of half its width.
      if (!reduced)
        moves.push(
          element.animate(
            { transform: ["scale(0.96)", "scale(1)"] },
            springTiming(SPRINGS.snappy, element.offsetWidth * 0.02),
          ),
        );
    }
    return () => {
      for (const move of moves) move.cancel();
    };
  }, [key, toast.replaces]);

  // Its time on screen starts again when it changes in place. An Undo
  // offer has no timer: its countdown ends it.
  const timed = !toast.leaving && !undo;
  useEffect(() => {
    if (!timed) return;
    const timer = window.setTimeout(
      () => leave((it) => it.key === key, "dismissed"),
      duration,
    );
    return () => window.clearTimeout(timer);
  }, [key, revision, timed, duration]);

  useLayoutEffect(() => {
    if (!toast.leaving) return;
    const element = ref.current!;
    const replaced = toast.leaving === "replaced";
    const from = halt(element, ["opacity", "transform"]);
    // On its own it fades in 0.25 s and gives 4% on the spring; under a new
    // toast it shrinks to a tenth in 0.3 s.
    const fade = replaced
      ? { duration: 300, easing: EASE_IN_OUT }
      : { duration: 250, easing: EASE_OUT };
    const fading = element.animate(
      { opacity: [from.opacity, "0"] },
      { ...fade, fill: "both" },
    );
    if (!prefersReducedMotion())
      element.animate(
        {
          transform: [from.transform, replaced ? "scale(0.1)" : "scale(0.96)"],
        },
        {
          ...(replaced
            ? fade
            : springTiming(SPRINGS.snappy, element.offsetWidth * 0.02)),
          fill: "both",
        },
      );
    let current = true;
    void settled([fading], fade.duration).then(() => {
      if (current) set(toasts.filter((it) => it.key !== key));
    });
    return () => {
      current = false;
    };
  }, [key, toast.leaving]);

  // An action closes its toast, unless it changed the toast in place. Undo
  // leaves the toast to the code that showed it, which says what came back.
  const choose = (event: MouseEvent, run: () => void, closes: boolean) => {
    event.stopPropagation();
    if (toast.leaving) return;
    run();
    if (closes && live(key)?.revision === revision)
      leave((it) => it.key === key, "dismissed");
  };
  const button = undo
    ? {
        label: undo.label ?? "Undo",
        run: undo.onUndo,
        closes: false,
        destructive: false,
      }
    : action && {
        label: action.label,
        run: action.onSelect,
        closes: true,
        destructive: action.destructive ?? false,
      };

  return (
    <div
      ref={ref}
      role="status"
      className="lift-toast"
      data-tone={tone}
      data-mark={undo || options.icon ? "" : undefined}
      onClick={() => leave((it) => it.key === key, "dismissed")}
    >
      <ToastMark
        // A change in place brings its mark in anew.
        key={`mark-${revision}`}
        icon={options.icon}
        first={revision === 0}
        countdown={
          undo && !toast.leaving
            ? {
                seconds: undo.seconds ?? UNDO_SECONDS,
                onDone: () => leave((it) => it.key === key, "dismissed"),
              }
            : undefined
        }
      />
      <span
        key={`words-${revision}`}
        className="lift-toast-words"
        data-again={revision > 0 ? "" : undefined}
      >
        {title && <span className="lift-toast-title">{title}</span>}
        <span>{message}</span>
      </span>
      {button && (
        <button
          type="button"
          className="lift-toast-action"
          data-destructive={button.destructive ? "" : undefined}
          onClick={(event) => choose(event, button.run, button.closes)}
        >
          {button.label}
        </button>
      )}
    </div>
  );
}

/** What stands in the icon's place: the icon, or Undo's countdown. */
function ToastMark({
  icon: Icon,
  countdown,
  first,
}: {
  icon: LucideIcon | undefined;
  countdown: { seconds: number; onDone: () => void } | undefined;
  /** With the toast as it arrives, not a change in place. */
  first: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
    // Telegram starts the icon's own animation 0.2 s after the toast's.
    const pop = ref.current?.animate(
      { opacity: [0, 1], transform: ["scale(0.5)", "scale(1)"] },
      {
        ...springTiming(SPRINGS.pop, 10),
        delay: first ? 200 : 0,
        fill: "both",
      },
    );
    return () => pop?.cancel();
  }, [first]);
  if (!countdown && !Icon) return null;
  return (
    <span ref={ref} className="lift-toast-mark" aria-hidden="true">
      {countdown ? (
        <UndoCountdown seconds={countdown.seconds} onDone={countdown.onDone} />
      ) : (
        Icon && <Icon />
      )}
    </span>
  );
}
