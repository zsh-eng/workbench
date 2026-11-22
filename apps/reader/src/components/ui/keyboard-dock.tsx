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
 * - `panel`: the panel shows, as stickers do. The dock opens here.
 * - `keyboard`: the field has focus and the system keyboard has slid up
 *   over the panel. The bar does not move, because the panel already held
 *   the keyboard's room. When the keyboard leaves, however it leaves, the
 *   panel is there again.
 * - `expanded`: the panel at full height, the bar at its top.
 * - `hidden`: put away, below the window.
 *
 * The field is always above where the keyboard will be before it takes
 * focus, so the browser has no reason to pan the page to it. The
 * keyboard's height is what the visual viewport lost, read each time it
 * shows and remembered, so the next open is already the right height.
 * Only `transform` animates.
 */

export type DockMode = "hidden" | "keyboard" | "panel" | "expanded";
type ShownMode = Exclude<DockMode, "hidden">;

const HEIGHT_KEY = "reader-keyboard-height-v2";
/** Less than this lost from the viewport is a toolbar, not a keyboard. */
const MIN_KEYBOARD = 120;
/** The page that stays in view above an expanded panel. */
const TOP_GAP = 56;
/** The move between modes, and how long a closing dock stays mounted. */
const MOVE_MS = 420;

function rememberedHeight(): number {
  try {
    const stored = Number(localStorage.getItem(HEIGHT_KEY));
    if (stored >= MIN_KEYBOARD && stored < window.innerHeight * 0.7)
      return stored;
  } catch {
    // A blocked store: the estimate below.
  }
  // A little more than an iPhone's keyboard with its bar of suggestions.
  // Too tall leaves a gap under the field until the keyboard is measured;
  // too short puts the field under the keyboard, and the page pans.
  return Math.round(Math.min(380, window.innerHeight * 0.46));
}

export interface KeyboardDockControl {
  mode: DockMode;
  /** Open, or still sliding away: render the bar and the panel. */
  present: boolean;
  /** The text field in the bar. */
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /**
   * Shows the keyboard, the panel or the expanded panel. Call it from the
   * tap itself: a phone shows its keyboard only for a focus made there.
   */
  show: (mode: ShownMode) => void;
  /** For the field: its own focus and blur move the dock too. */
  fieldProps: { onFocus: () => void; onBlur: () => void };
  /**
   * For the button that swaps the keyboard and the panel. A press can
   * take the field's focus before its click, so the button goes by what
   * showed when it was pressed.
   */
  toggleProps: { onPointerDown: () => void; onClick: () => void };
  /** The keyboard's height, measured or estimated. */
  keyboardHeight: number;
  /**
   * The field has focus and no on-screen keyboard came, as with a
   * hardware keyboard: the panel stays in view under the field, unless a
   * stand-in keyboard is drawn there.
   */
  bare: boolean;
  /** For KeyboardDock. */
  internal: {
    probeRef: RefObject<HTMLDivElement | null>;
    onDismiss: () => void;
  };
}

export function useKeyboardDock({
  open,
  onDismiss,
  fieldRef: givenFieldRef,
  keyboard = "auto",
}: {
  open: boolean;
  /** A pull down on the handle asks to put the dock away. */
  onDismiss: () => void;
  /** The field's own ref, when its owner already keeps one. */
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /**
   * `drawn`: no on-screen keyboard is waited for (Design ideas draws one).
   * `system`: an on-screen keyboard is always expected.
   */
  keyboard?: "auto" | "drawn" | "system";
}): KeyboardDockControl {
  const [shown, setShown] = useState<ShownMode>("panel");
  const [present, setPresent] = useState(open);
  const [entered, setEntered] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(rememberedHeight);
  const [bare, setBare] = useState(false);
  const ownFieldRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldRef = givenFieldRef ?? ownFieldRef;
  const probeRef = useRef<HTMLDivElement | null>(null);
  const mode: DockMode = open && entered ? shown : "hidden";
  const modeRef = useRef(mode);
  modeRef.current = mode;
  /** The keyboard has been seen since the field last took focus. */
  const keyboardSeen = useRef(false);

  // It mounts below the window, then rises; closing, it stays for the fall.
  useEffect(() => {
    if (open) {
      setPresent(true);
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setEntered(true));
      });
      return () => cancelAnimationFrame(frame);
    }
    setEntered(false);
    const timer = window.setTimeout(() => {
      setPresent(false);
      setShown("panel");
    }, MOVE_MS + 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  const show = useCallback(
    (next: ShownMode) => {
      // The mode first, so the field's own focus and blur find it settled.
      modeRef.current = next;
      setShown(next);
      if (next === "keyboard") {
        keyboardSeen.current = false;
        fieldRef.current?.focus({ preventScroll: true });
      } else fieldRef.current?.blur();
    },
    [fieldRef],
  );

  const fieldProps = useMemo(
    () => ({
      onFocus: () => {
        if (modeRef.current === "keyboard" || modeRef.current === "hidden")
          return;
        keyboardSeen.current = false;
        modeRef.current = "keyboard";
        setShown("keyboard");
      },
      // The keyboard went with the focus: the panel is there again.
      onBlur: () => {
        if (modeRef.current !== "keyboard") return;
        modeRef.current = "panel";
        setShown("panel");
      },
    }),
    [],
  );

  const pressed = useRef<DockMode>("panel");
  const toggleProps = useMemo(
    () => ({
      onPointerDown: () => {
        pressed.current = modeRef.current;
      },
      onClick: () =>
        show(pressed.current === "keyboard" ? "panel" : "keyboard"),
    }),
    [show],
  );

  // The keyboard's real height, each time it shows. What the visual
  // viewport lost of the window is the keyboard: the window is measured
  // by a fixed probe, because Safari's own innerHeight shrinks with it.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !present) return;
    let settle = 0;
    const read = () => {
      if (modeRef.current !== "keyboard") return;
      if (Math.abs(viewport.scale - 1) > 0.01) return;
      // Safari may pan to a focused field that is already in view. The
      // dock is fixed, so the page goes back.
      if (viewport.offsetTop > 0) window.scrollTo(0, 0);
      const windowHeight = probeRef.current?.offsetHeight ?? 0;
      const lost = Math.round(windowHeight - viewport.height);
      window.clearTimeout(settle);
      if (lost >= MIN_KEYBOARD) {
        keyboardSeen.current = true;
        setBare(false);
        // The viewport passes through other heights as the keyboard
        // arrives: the one it rests at is the keyboard's.
        settle = window.setTimeout(() => {
          setKeyboardHeight(lost);
          try {
            localStorage.setItem(HEIGHT_KEY, String(lost));
          } catch {
            // Kept for this visit only.
          }
        }, 150);
      } else if (keyboardSeen.current) {
        // The keyboard left and the field kept its focus (a hardware
        // keyboard, or the system's own dismissal): the panel returns.
        keyboardSeen.current = false;
        show("panel");
      }
    };
    viewport.addEventListener("resize", read);
    viewport.addEventListener("scroll", read);
    return () => {
      window.clearTimeout(settle);
      viewport.removeEventListener("resize", read);
      viewport.removeEventListener("scroll", read);
    };
  }, [present, show]);

  // A field with focus and no keyboard after a moment: there is none.
  useEffect(() => {
    if (mode !== "keyboard") {
      setBare(false);
      return;
    }
    if (keyboard === "system") return;
    const timer = window.setTimeout(
      () => {
        if (!keyboardSeen.current) setBare(true);
      },
      // A pointer that is not a finger has no keyboard to wait for.
      keyboard === "auto" && window.matchMedia("(pointer: coarse)").matches
        ? 700
        : 0,
    );
    return () => window.clearTimeout(timer);
  }, [keyboard, mode]);

  const internal = useMemo(() => ({ probeRef, onDismiss }), [onDismiss]);
  return {
    mode,
    present,
    fieldRef,
    show,
    fieldProps,
    toggleProps,
    keyboardHeight,
    bare,
    internal,
  };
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
  /** A drawn keyboard, for a browser without one (Design ideas). */
  standIn?: ReactNode;
  className?: string;
}) {
  const { mode, present, keyboardHeight, bare } = dock;
  const { probeRef, onDismiss } = dock.internal;
  const root = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(60);
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight);

  useLayoutEffect(() => {
    const probe = probeRef.current!;
    const sizes = new ResizeObserver(() => {
      setWindowHeight(probe.offsetHeight);
      if (barRef.current) setBarHeight(barRef.current.offsetHeight);
    });
    sizes.observe(probe);
    if (barRef.current) sizes.observe(barRef.current);
    setWindowHeight(probe.offsetHeight);
    if (barRef.current) setBarHeight(barRef.current.offsetHeight);
    return () => sizes.disconnect();
  }, [probeRef, present]);

  // The dock is as tall as it ever gets and slides down by what is hidden,
  // so a change of mode moves one transform.
  const full = Math.max(barHeight + keyboardHeight, windowHeight - TOP_GAP);
  const visible =
    mode === "hidden"
      ? -48
      : mode === "expanded"
        ? full
        : barHeight + keyboardHeight;
  const offset = full - visible;

  // A drag on the handle: up expands, down from full height returns to
  // the panel, and down from the panel puts the dock away.
  const drag = useRef<{ y: number; at: number; start: number } | null>(null);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (mode === "keyboard" || mode === "hidden" || event.button !== 0) return;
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
    if (mode === "expanded" && down) dock.show("panel");
    else if (mode === "panel" && down) onDismiss();
    else if (mode === "panel" && up) dock.show("expanded");
  };

  // Under the keyboard there is only the surface: nothing shows through a
  // translucent keyboard, and nothing takes a tap.
  const covered = mode === "keyboard" && (!bare || Boolean(standIn));
  return (
    <>
      {/* As tall as the window, keyboard or no: what the dock measures by. */}
      <div ref={probeRef} className="keyboard-dock-probe" aria-hidden="true" />
      <div
        ref={root}
        role="region"
        aria-label={label}
        data-keyboard-dock={mode}
        inert={mode === "hidden"}
        className={cn("keyboard-dock", className)}
        style={
          {
            height: full,
            visibility: present ? undefined : "hidden",
            "--dock-offset": `${offset}px`,
            "--dock-keyboard": `${keyboardHeight}px`,
          } as React.CSSProperties
        }
      >
        {present && (
          <>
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
            <div
              className="keyboard-dock-panel"
              style={{ height: full - barHeight }}
            >
              <div
                className="keyboard-dock-content"
                inert={covered}
                data-covered={covered ? "" : undefined}
                style={{
                  height:
                    mode === "expanded" ? full - barHeight : keyboardHeight,
                }}
              >
                {panel}
              </div>
              {standIn && (
                <div
                  className="keyboard-dock-stand-in"
                  data-shown={mode === "keyboard" && bare ? "" : undefined}
                  aria-hidden="true"
                  style={{ height: keyboardHeight }}
                >
                  {standIn}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
