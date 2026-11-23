import { cn } from "@/lib/utils";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import "./keyboard-dock.css";

/*
 * A composer that keeps its place while what is under it changes, after
 * Telegram's message field and its sticker panel. The bar floats over the
 * page and holds a text field. Under it is the keyboard's room, exactly as
 * tall as the on-screen keyboard and never taller: what needs a whole
 * sheet has its own.
 *
 * - `keyboard`: the field has focus and the system keyboard is in the
 *   room. Nothing of the dock is behind it, so the page shows through.
 * - `panel`: a tray is in the room instead, as stickers are. It slides up
 *   from the bottom edge as the keyboard goes.
 * - `hidden`: put away. The bar fades and the tray falls.
 *
 * The bar does not move between the two, because the room is the
 * keyboard's size. The field is in its place before it takes focus, so the
 * browser has no reason to pan the page to it. The keyboard's height is
 * what the visual viewport lost, read each time it shows and remembered,
 * so the next open is already the right height.
 */

export type DockMode = "hidden" | "keyboard" | "panel";
type ShownMode = Exclude<DockMode, "hidden">;

const HEIGHT_KEY = "reader-keyboard-height-v2";
/** Less than this lost from the viewport is a toolbar, not a keyboard. */
const MIN_KEYBOARD = 120;
/** How long a closing dock stays mounted: its fall. */
const LEAVE_MS = 200;
/**
 * The tray waits this long behind a keyboard that is leaving, so the two
 * do not cross: Telegram's panel starts about this long after its keyboard
 * goes.
 */
const TRAY_WAIT_MS = 110;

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
   * Shows the keyboard or the panel. Call it from the tap itself: a phone
   * shows its keyboard only for a focus made there.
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
    /** The tray comes after a keyboard that showed: it waits for it. */
    afterKeyboard: boolean;
  };
}

export function useKeyboardDock({
  open,
  opensTo = "panel",
  fieldRef: givenFieldRef,
  keyboard = "auto",
}: {
  /**
   * The owner opens and closes the dock. Closing, the dock takes the
   * field's focus itself: an owner that blurred the field first would
   * show the panel on the way out.
   */
  open: boolean;
  /**
   * What each opening shows. `keyboard` gives the field focus as the dock
   * opens, so `open` must turn true within a tap.
   */
  opensTo?: ShownMode;
  /** The field's own ref, when its owner already keeps one. */
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /**
   * `drawn`: no on-screen keyboard is waited for (Design ideas draws one).
   * `system`: an on-screen keyboard is always expected.
   */
  keyboard?: "auto" | "drawn" | "system";
}): KeyboardDockControl {
  const [shown, setShown] = useState<ShownMode>(opensTo);
  const [wasOpen, setWasOpen] = useState(open);
  // Closing, it stays for the fall.
  const [leaving, setLeaving] = useState(false);
  // Opening to the panel, it mounts put away, then shows.
  const [risen, setRisen] = useState(false);
  if (wasOpen !== open) {
    setWasOpen(open);
    setLeaving(!open);
    if (open) setShown(opensTo);
  }
  const present = open || leaving;
  const [keyboardHeight, setKeyboardHeight] = useState(rememberedHeight);
  const [bare, setBare] = useState(false);
  const ownFieldRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldRef = givenFieldRef ?? ownFieldRef;
  const probeRef = useRef<HTMLDivElement | null>(null);
  const up = opensTo === "keyboard" ? open : open && risen;
  const mode: DockMode = up ? shown : "hidden";
  const modeRef = useRef(mode);
  modeRef.current = mode;
  /** The keyboard has been seen since the field last took focus. */
  const keyboardSeen = useRef(false);

  useEffect(() => {
    if (open) {
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setRisen(true));
      });
      return () => cancelAnimationFrame(frame);
    }
    setRisen(false);
    // By now the dock is hidden, so this blur does not ask for the panel.
    fieldRef.current?.blur();
  }, [open, fieldRef]);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), LEAVE_MS + 40);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  // In the commit of the tap that opened it, so a phone shows its keyboard.
  useLayoutEffect(() => {
    if (!open || opensTo !== "keyboard") return;
    keyboardSeen.current = false;
    fieldRef.current?.focus({ preventScroll: true });
  }, [open, opensTo, fieldRef]);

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
        // The keyboard left and the field kept its focus: a hardware
        // keyboard took over. The field stays, with the panel under it.
        keyboardSeen.current = false;
        setBare(true);
      }
    };
    viewport.addEventListener("resize", read);
    viewport.addEventListener("scroll", read);
    return () => {
      window.clearTimeout(settle);
      viewport.removeEventListener("resize", read);
      viewport.removeEventListener("scroll", read);
    };
  }, [present]);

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

  // Whether an on-screen keyboard was up when the panel was asked for.
  const [afterKeyboard, setAfterKeyboard] = useState(false);
  const wasMode = useRef(mode);
  if (wasMode.current !== mode) {
    if (mode === "panel")
      setAfterKeyboard(wasMode.current === "keyboard" && !bare);
    wasMode.current = mode;
  }
  const internal = useMemo(
    () => ({ probeRef, afterKeyboard }),
    [afterKeyboard],
  );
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
  /**
   * The composer: a field with `dock.fieldRef` and `dock.fieldProps`. It
   * floats over the page, so it draws its own surfaces
   * (`keyboard-dock-glass`).
   */
  bar: ReactNode;
  /** What takes the keyboard's place, in a tray. */
  panel: ReactNode;
  /** A drawn keyboard, for a browser without one (Design ideas). */
  standIn?: ReactNode;
  className?: string;
}) {
  const { mode, present, keyboardHeight, bare } = dock;
  const { probeRef, afterKeyboard } = dock.internal;
  const barRef = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(56);

  useLayoutEffect(() => {
    const element = barRef.current;
    if (!element) return;
    const sizes = new ResizeObserver(() => setBarHeight(element.offsetHeight));
    sizes.observe(element);
    setBarHeight(element.offsetHeight);
    return () => sizes.disconnect();
  }, [present]);

  // The drawn keyboard stands where the real one would be. Without either,
  // as with a hardware keyboard, the tray shows under a field in focus.
  const drawn = Boolean(standIn) && mode === "keyboard" && bare;
  const tray = mode === "panel" || (mode === "keyboard" && bare && !standIn);
  return (
    <>
      {/* As tall as the window, keyboard or no: what the keyboard is
          measured against. */}
      <div ref={probeRef} className="keyboard-dock-probe" aria-hidden="true" />
      <div
        role="region"
        aria-label={label}
        data-keyboard-dock={mode}
        // The Reader leaves a press in a composer to the composer.
        data-note-composer={mode === "hidden" ? undefined : ""}
        inert={mode === "hidden"}
        className={cn("keyboard-dock", className)}
        style={{
          height: barHeight + keyboardHeight,
          visibility: present ? undefined : "hidden",
        }}
      >
        {present && (
          <div className="keyboard-dock-inner">
            <div
              ref={barRef}
              className="keyboard-dock-bar"
              data-keyboard-dock-bar=""
            >
              {bar}
            </div>
            <div
              className="keyboard-dock-well"
              style={{ height: keyboardHeight }}
            >
              <div
                className="keyboard-dock-tray"
                data-keyboard-dock-tray=""
                data-shown={tray ? "" : undefined}
                inert={!tray}
                style={{
                  ["--dock-tray-wait" as string]:
                    afterKeyboard || standIn ? `${TRAY_WAIT_MS}ms` : "0ms",
                }}
              >
                {panel}
              </div>
              {standIn && (
                <div
                  className="keyboard-dock-tray"
                  data-shown={drawn ? "" : undefined}
                  aria-hidden="true"
                >
                  {standIn}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
