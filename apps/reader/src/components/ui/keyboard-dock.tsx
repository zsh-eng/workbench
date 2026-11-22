import { keyboardInset } from "@/hooks/use-keyboard-inset";
import { cn } from "@/lib/utils";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import "./keyboard-dock.css";

/*
 * A composer that keeps its place while what is under it changes, after
 * Telegram's message field and its sticker panel. The bar holds a text
 * field. Under it is a panel exactly as tall as the on-screen keyboard.
 *
 * - `panel`: the panel shows, as stickers do.
 * - `keyboard`: the field has focus and the system keyboard has slid up
 *   over the panel. The bar does not move, because the panel already held
 *   the keyboard's room. Leaving the field uncovers the panel again.
 * - `expanded`: the panel at full height, the bar at its top.
 * - `closed`: only the bar, at the foot of the window.
 *
 * The keyboard's height is read from the visual viewport each time it
 * shows, and remembered, so the first open is already the right height.
 * Only `transform` animates. A browser with no on-screen keyboard can be
 * given a drawn one (`standIn`) so the motion can still be judged.
 */

export type DockMode = "closed" | "keyboard" | "panel" | "expanded";

const HEIGHT_KEY = "reader-keyboard-height-v1";
/** Less than this lost from the viewport is a toolbar, not a keyboard. */
const MIN_KEYBOARD = 120;
/** The page that stays in view above an expanded panel. */
const TOP_GAP = 56;

function rememberedHeight(): number {
  try {
    const stored = Number(localStorage.getItem(HEIGHT_KEY));
    if (stored >= MIN_KEYBOARD && stored < window.innerHeight * 0.7)
      return stored;
  } catch {
    // A blocked store: the estimate below.
  }
  // An iPhone's keyboard with its suggestions, about two fifths of the
  // window; a short window keeps room for the page.
  return Math.round(Math.min(346, window.innerHeight * 0.42));
}

export interface KeyboardDockControl {
  mode: DockMode;
  /** The text field in the bar. */
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /**
   * Shows the keyboard, the panel or the expanded panel. Call it from the
   * tap itself: a phone shows its keyboard only for a focus made there.
   */
  open: (mode: Exclude<DockMode, "closed">) => void;
  close: () => void;
  /** For the field: its own focus and blur move the dock too. */
  fieldProps: { onFocus: () => void; onBlur: () => void };
  /** The keyboard's height, measured or estimated. */
  keyboardHeight: number;
  /** No on-screen keyboard came for the focused field: draw the stand-in. */
  standsIn: boolean;
}

export function useKeyboardDock({
  initial = "closed",
  keyboard = "auto",
}: {
  initial?: DockMode;
  /** `drawn` never waits for a system keyboard; `system` never draws one. */
  keyboard?: "auto" | "drawn" | "system";
} = {}): KeyboardDockControl {
  const [mode, setMode] = useState<DockMode>(initial);
  const [keyboardHeight, setKeyboardHeight] = useState(rememberedHeight);
  const [standsIn, setStandsIn] = useState(keyboard === "drawn");
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const open = useCallback((next: Exclude<DockMode, "closed">) => {
    // The mode first, so the field's own focus and blur find it settled.
    modeRef.current = next;
    setMode(next);
    if (next === "keyboard") fieldRef.current?.focus({ preventScroll: true });
    else fieldRef.current?.blur();
  }, []);
  const close = useCallback(() => {
    modeRef.current = "closed";
    setMode("closed");
    fieldRef.current?.blur();
  }, []);

  const fieldProps = useMemo(
    () => ({
      onFocus: () => {
        if (modeRef.current !== "keyboard") {
          modeRef.current = "keyboard";
          setMode("keyboard");
        }
      },
      // The system put the keyboard away (its own key, or a swipe): the
      // dock goes with it, as Telegram's does.
      onBlur: () => {
        if (modeRef.current === "keyboard") {
          modeRef.current = "closed";
          setMode("closed");
        }
      },
    }),
    [],
  );

  // The keyboard's real height, each time it shows.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const read = () => {
      if (modeRef.current !== "keyboard") return;
      const inset = keyboardInset(viewport);
      if (inset < MIN_KEYBOARD) return;
      setStandsIn(false);
      setKeyboardHeight(inset);
      try {
        localStorage.setItem(HEIGHT_KEY, String(inset));
      } catch {
        // Kept for this visit only.
      }
    };
    viewport.addEventListener("resize", read);
    return () => viewport.removeEventListener("resize", read);
  }, []);

  // A field with focus and no keyboard after a moment: there is none.
  useEffect(() => {
    if (keyboard !== "auto") return;
    if (mode !== "keyboard") return;
    const viewport = window.visualViewport;
    const timer = window.setTimeout(
      () => {
        if (!viewport || keyboardInset(viewport) < MIN_KEYBOARD)
          setStandsIn(true);
      },
      // A pointer that is not a finger has no keyboard to wait for.
      window.matchMedia("(pointer: coarse)").matches ? 700 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [keyboard, mode]);

  return { mode, fieldRef, open, close, fieldProps, keyboardHeight, standsIn };
}

export function KeyboardDock({
  dock,
  label,
  bar,
  panel,
  standIn,
  className,
}: {
  dock: KeyboardDockControl;
  /** Names the dock for a screen reader. */
  label: string;
  /** The composer: a field with `dock.fieldRef` and `dock.fieldProps`. */
  bar: ReactNode;
  /** What takes the keyboard's place. */
  panel: ReactNode;
  /** A drawn keyboard, for a browser without one. */
  standIn?: ReactNode;
  className?: string;
}) {
  const { mode, keyboardHeight, standsIn } = dock;
  const root = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(60);
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight);

  useLayoutEffect(() => {
    const element = barRef.current!;
    const observer = new ResizeObserver(() =>
      setBarHeight(element.offsetHeight),
    );
    observer.observe(element);
    setBarHeight(element.offsetHeight);
    const resized = () => setWindowHeight(window.innerHeight);
    window.addEventListener("resize", resized);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resized);
    };
  }, []);

  // The dock is as tall as it ever gets and slides down by what is hidden,
  // so a change of mode moves one transform.
  const full = Math.max(barHeight + keyboardHeight, windowHeight - TOP_GAP);
  const visible =
    mode === "expanded"
      ? full
      : mode === "closed"
        ? barHeight
        : barHeight + keyboardHeight;
  const offset = full - visible;

  // Safari may scroll the page to a focused field that is already in
  // view; the dock is fixed, so the page goes back.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || mode !== "keyboard") return;
    const settle = () => {
      if (viewport.offsetTop > 0) window.scrollTo(0, 0);
    };
    viewport.addEventListener("scroll", settle);
    return () => viewport.removeEventListener("scroll", settle);
  }, [mode]);

  // A drag on the handle: down from the panel closes, up expands, and
  // down from full height returns to the panel.
  const drag = useRef<{ y: number; at: number; start: number } | null>(null);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (mode === "keyboard" || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { y: event.clientY, at: event.timeStamp, start: offset };
    root.current!.dataset.dragging = "";
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    const next = Math.min(
      full - barHeight,
      Math.max(0, from.start + event.clientY - from.y),
    );
    root.current!.style.setProperty("--dock-offset", `${next}px`);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    drag.current = null;
    delete root.current!.dataset.dragging;
    root.current!.style.setProperty("--dock-offset", `${offset}px`);
    const moved = event.clientY - from.y;
    const speed = moved / Math.max(1, event.timeStamp - from.at);
    if (Math.abs(moved) < 6) return;
    const down = moved > 48 || speed > 0.5;
    const up = moved < -48 || speed < -0.5;
    if (mode === "expanded" && down) dock.open("panel");
    else if (mode === "panel" && down) dock.close();
    else if (mode === "panel" && up) dock.open("expanded");
    else if (mode === "closed" && up) dock.open("panel");
  };

  const covered = mode === "keyboard";
  return (
    <div
      ref={root}
      role="region"
      aria-label={label}
      data-keyboard-dock={mode}
      className={cn("keyboard-dock", className)}
      style={
        {
          height: full,
          "--dock-offset": `${offset}px`,
          "--dock-keyboard": `${keyboardHeight}px`,
        } as React.CSSProperties
      }
    >
      <div ref={barRef} className="keyboard-dock-bar">
        <div
          className="keyboard-dock-handle"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span />
        </div>
        {bar}
      </div>
      <div className="keyboard-dock-panel" style={{ height: full - barHeight }}>
        <div
          className="keyboard-dock-content"
          // Under the keyboard there is only the surface: nothing shows
          // through a translucent keyboard, and nothing takes a tap.
          inert={covered || mode === "closed"}
          data-covered={covered ? "" : undefined}
          style={{
            height: mode === "expanded" ? full - barHeight : keyboardHeight,
          }}
        >
          {panel}
        </div>
        {standIn && (
          <div
            className="keyboard-dock-stand-in"
            data-shown={covered && standsIn ? "" : undefined}
            aria-hidden="true"
            style={{ height: keyboardHeight }}
          >
            {standIn}
          </div>
        )}
      </div>
    </div>
  );
}
