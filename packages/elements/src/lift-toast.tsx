import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent } from "react";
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
import { SPRINGS } from "./spring";
import { UNDO_SECONDS, UndoCountdown } from "./toast";
import "./toast.css";

import {
  subscribe,
  snapshot,
  hasLiftToast,
  live,
  leave,
  remove,
  visibleDeadline,
  type Shown,
  type LiftToastIcon,
} from "./lift-toast-store";
export {
  visibleDeadline,
  showLiftToast,
  dismissLiftToast,
  hasLiveLiftToast,
  type LiftToast,
  type LiftToastIcon,
  type LiftToastOptions,
} from "./lift-toast-store";

export function useLiftToastVisible() {
  return useSyncExternalStore(subscribe, hasLiftToast, () => false);
}

/** Draws the toasts. One for the whole app. */
export function LiftToastHost() {
  const shown = useSyncExternalStore(subscribe, snapshot);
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
  const duration = options.duration ?? (action || tone === "error" ? 8000 : 3000);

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
        element.animate({ opacity: [0, 1] }, { duration: 300, easing: EASE_IN_OUT, fill: "both" }),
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
    const node = ref.current!;
    const timer = visibleDeadline(duration, () => leave((it) => it.key === key, "dismissed"));
    const hover = window.matchMedia("(hover: hover)");
    const sync = () => {
      if (
        document.hidden ||
        node.matches(":focus-within") ||
        (action && hover.matches && node.matches(":hover"))
      )
        timer.pause();
      else timer.resume();
    };
    const events = ["pointerenter", "pointerleave", "focusin", "focusout"];
    const update = () =>
      queueMicrotask(() => {
        if (active) sync();
      });
    let active = true;
    events.forEach((event) => node.addEventListener(event, update));
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      active = false;
      timer.pause();
      events.forEach((event) => node.removeEventListener(event, update));
      document.removeEventListener("visibilitychange", sync);
    };
  }, [key, revision, timed, duration, action]);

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
    const fading = element.animate({ opacity: [from.opacity, "0"] }, { ...fade, fill: "both" });
    if (!prefersReducedMotion())
      element.animate(
        {
          transform: [from.transform, replaced ? "scale(0.1)" : "scale(0.96)"],
        },
        {
          ...(replaced ? fade : springTiming(SPRINGS.snappy, element.offsetWidth * 0.02)),
          fill: "both",
        },
      );
    let current = true;
    void settled([fading], fade.duration).then(() => {
      if (current) remove(key);
    });
    return () => {
      current = false;
    };
  }, [key, toast.leaving]);

  // An action closes its toast, unless it changed the toast in place. Undo
  // leaves the toast to the code that showed it, which says what came back.
  const choose = (event: MouseEvent, run: () => void, closes: boolean) => {
    event.stopPropagation();
    if (toast.leaving || live(key)?.revision !== revision) return;
    run();
    if (closes && live(key)?.revision === revision) leave((it) => it.key === key, "dismissed");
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
      inert={!!toast.leaving}
      data-replaces={toast.replaces || undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <ToastMark
        // A change in place brings its mark in anew.
        key={`mark-${revision}`}
        icon={options.icon}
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
}: {
  icon: LiftToastIcon | undefined;
  countdown: { seconds: number; onDone: () => void } | undefined;
}) {
  if (!countdown && !Icon) return null;
  return (
    <span className="lift-toast-mark" aria-hidden="true">
      {countdown ? (
        <UndoCountdown seconds={countdown.seconds} onDone={countdown.onDone} />
      ) : (
        Icon && <Icon />
      )}
    </span>
  );
}
