import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { createPortal } from "react-dom";
import "./lift-menu.css";
import {
  EASE_IN_OUT,
  EASE_OUT,
  prefersReducedMotion,
  retarget,
  settled,
  springTiming,
} from "./lift-motion";
import { SPRINGS } from "./spring";

export type LiftIcon = ComponentType<{ className?: string }>;

let triggerHaptic: () => void = () => {
  if (typeof navigator !== "undefined") navigator.vibrate?.(10);
};

/** Optional app-level haptic hook (e.g., iOS Safari switch-click trick). */
export function configureLiftMenuHaptics(fn: () => void) {
  triggerHaptic = fn;
}

function CheckMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/*
 * The lift menu, after Telegram for iOS. A long press shrinks a part of the
 * page a little; when the press completes, the part lifts over a blurred
 * copy of the page, a menu grows out of its lower edge, and both ride one
 * spring. An action closes the menu, and its toast (lift-toast.tsx) arrives
 * in the same frame, so one motion hands over to the next.
 *
 * The numbers are Telegram's (ContextGesture, ContextControllerSourceNode,
 * ContextControllerExtractedPresentationNode):
 *
 * - Press: nothing for 0.12 s, then 0.2 s of shrinking by 15 px of width,
 *   at an even rate. The menu opens at 0.32 s.
 * - Open: one spring for the part and the menu (`SPRINGS.lift`); the page
 *   blurs in 0.2 s; the menu is opaque after 0.05 s.
 * - Close: everything returns in 0.2 s, ease in and out.
 *
 * Only opacity and transform change, through the Web Animations API, so the
 * browser can run every part off the main thread. The page is blurred once,
 * as a backdrop filter that fades in; the lifted part is a still copy above
 * it, and the original hides until the copy is back in its place.
 */

/** A row of the menu, or a line between groups of rows. */
export type LiftMenuItem =
  | { type: "separator" }
  | {
      type?: "action";
      label: string;
      icon?: LiftIcon;
      /** The current choice in a group of choices. */
      checked?: boolean;
      destructive?: boolean;
      disabled?: boolean;
      onSelect: () => void;
      /**
       * When the action runs. "closing" (the default) is at the tap, as the
       * menu starts to close, so that a toast and the menu move as one.
       * "closed" waits for the menu to go, for a dialog. "leaving" is at
       * the tap for an action that changes the page: the lifted part fades
       * where it is, because its place is going away.
       */
      when?: "closing" | "closed" | "leaving";
    };

export interface LiftMenuOptions {
  /** Names the menu for assistive technology: what the actions are for. */
  label: string;
  /** The rows, read when the press completes. */
  items: () => LiftMenuItem[];
  /** Lift on a card: for a row that has no surface of its own. */
  plate?: boolean;
  disabled?: boolean;
}

type Session = {
  id: number;
  /** The part that lifts. */
  target: HTMLElement;
  /** Where the part was before the press shrank it. */
  rect: DOMRect;
  pressScale: number;
  /** Where the finger was when the press completed. */
  finger: { x: number; y: number };
  label: string;
  plate: boolean;
  items: LiftMenuItem[];
};

type State = { session: Session | null };

let state: State = { session: null };
const listeners = new Set<() => void>();
let ids = 0;

function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What the open menu takes from the finger that opened it. */
type Surface = {
  fingerMoved: (x: number, y: number) => void;
  fingerLifted: (x: number, y: number) => void;
  close: (how?: "return" | "fade" | "instant") => Promise<void>;
};
let surface: Surface | null = null;

/** Seconds a finger rests before the part starts to shrink. */
const PRESS_DELAY_MS = 120;
/** The shrink; the menu opens when it ends. */
const PRESS_MS = 200;
/** The press takes this much off the part's width. */
const PRESS_INSET = 15;
/** Movement that makes a touch a scroll, or a held finger a choice. */
const SLOP = 10;

/* The layout, from ContextControllerExtractedPresentationNode. */
const MENU_GAP = 7;
const EDGE = 12;
const TOP_INSET = 8;
const BOTTOM_INSET = 10;
/** A part too tall for the screen with its menu shrinks, but not below this. */
const MIN_PREVIEW_SCALE = 0.5;
/** A still copy of an element: a clone, with its canvases drawn. */
function snapshot(target: HTMLElement): HTMLElement {
  const copy = target.cloneNode(true) as HTMLElement;
  const drawn = target.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((canvas, index) => {
    try {
      canvas.getContext("2d")?.drawImage(drawn[index]!, 0, 0);
    } catch {
      // A canvas that cannot be read stays blank; the cover is under it.
    }
  });
  // The image is in memory; decoding it in step keeps the swap in one frame.
  for (const image of copy.querySelectorAll("img")) {
    image.decoding = "sync";
    image.loading = "eager";
  }
  for (const element of copy.querySelectorAll("[id]"))
    element.removeAttribute("id");
  return copy;
}

/**
 * Makes a long press on an element open its lift menu. Returns a ref for
 * the element that takes the press. The part that lifts is the descendant
 * marked `data-lift-preview`, or the element itself.
 *
 * Touch only: a pointer has the hover button and the right click.
 */
export function useLiftMenu(options: LiftMenuOptions) {
  const [source, setSource] = useState<HTMLElement | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  useEffect(() => {
    if (!source) return;
    return attachPress(source, () => latest.current);
  }, [source]);
  return setSource;
}

function attachPress(
  source: HTMLElement,
  options: () => LiftMenuOptions,
): () => void {
  type Press = {
    touch: number;
    x: number;
    y: number;
    target: HTMLElement;
    delay: number;
    shrink: Animation | null;
    opened: boolean;
  };
  let press: Press | null = null;
  // A lifted finger may still send a click and a context menu.
  let quietUntil = 0;

  const release = () => {
    if (!press) return;
    window.clearTimeout(press.delay);
    const { shrink, target } = press;
    press = null;
    if (!shrink) return;
    const transform = getComputedStyle(target).transform;
    shrink.cancel();
    target.animate(
      { transform: [transform, "none"] },
      { duration: 200, easing: EASE_OUT },
    );
  };

  const open = (rect: DOMRect, pressScale: number) => {
    if (!press || press.opened || state.session) return;
    const { label, items, plate = false } = options();
    press.opened = true;
    triggerHaptic();
    setState({
      session: {
        id: ++ids,
        target: press.target,
        rect,
        pressScale,
        finger: { x: press.x, y: press.y },
        label,
        plate,
        items: items(),
      },
    });
  };

  const shrink = () => {
    if (!press) return;
    const { target } = press;
    const rect = target.getBoundingClientRect();
    if (rect.width === 0) return release();
    const scale = Math.max(0.7, (rect.width - PRESS_INSET) / rect.width);
    const reduced = prefersReducedMotion();
    // A timer opens the menu, not the animation's end: a page that draws
    // no frames must still answer the press.
    press.delay = window.setTimeout(
      () => open(rect, reduced ? 1 : scale),
      PRESS_MS,
    );
    if (reduced) return;
    press.shrink = target.animate(
      { transform: ["scale(1)", `scale(${scale})`] },
      { duration: PRESS_MS, easing: "linear", fill: "forwards" },
    );
  };

  const touchOf = (event: TouchEvent) =>
    Array.from(event.changedTouches).find(
      (touch) => touch.identifier === press?.touch,
    );

  const onStart = (event: TouchEvent) => {
    if (press) return release();
    if (event.touches.length !== 1 || state.session || options().disabled)
      return;
    const touch = event.changedTouches[0]!;
    // The screen's edge belongs to the swipe back.
    if (touch.clientX < 8) return;
    press = {
      touch: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      target:
        source.querySelector<HTMLElement>("[data-lift-preview]") ?? source,
      delay: window.setTimeout(shrink, PRESS_DELAY_MS),
      shrink: null,
      opened: false,
    };
  };

  const onMove = (event: TouchEvent) => {
    const touch = touchOf(event);
    if (!press || !touch) return;
    if (press.opened) {
      // The page stays still under an open menu.
      event.preventDefault();
      surface?.fingerMoved(touch.clientX, touch.clientY);
      return;
    }
    if (Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > SLOP)
      release();
  };

  const onEnd = (event: TouchEvent) => {
    const touch = touchOf(event);
    if (!press || !touch) return;
    if (!press.opened) return release();
    // No click follows: the press was not a tap on the link.
    event.preventDefault();
    quietUntil = performance.now() + 500;
    press = null;
    surface?.fingerLifted(touch.clientX, touch.clientY);
  };

  const onCancel = () => {
    if (!press) return;
    if (!press.opened) return release();
    quietUntil = performance.now() + 500;
    press = null;
    surface?.fingerLifted(Number.NaN, Number.NaN);
  };

  const quiet = (event: Event) => {
    if (!press?.opened && performance.now() > quietUntil) return;
    event.preventDefault();
    event.stopPropagation();
  };

  // Safari's own long press would show the link's preview, select text or
  // pick the link up to drag it.
  const style = source.style;
  const before = {
    callout: style.getPropertyValue("-webkit-touch-callout"),
    select: style.getPropertyValue("-webkit-user-select"),
    drag: style.getPropertyValue("-webkit-user-drag"),
  };
  const touchDevice = navigator.maxTouchPoints > 0;
  if (touchDevice) {
    style.setProperty("-webkit-touch-callout", "none");
    style.setProperty("-webkit-user-select", "none");
    style.setProperty("user-select", "none");
    style.setProperty("-webkit-user-drag", "none");
  }

  // Safari cancels a scroll only for a listener that was there, and was
  // not passive, before the touch began.
  source.addEventListener("touchstart", onStart, { passive: true });
  source.addEventListener("touchmove", onMove, { passive: false });
  source.addEventListener("touchend", onEnd, { passive: false });
  source.addEventListener("touchcancel", onCancel);
  source.addEventListener("click", quiet, true);
  source.addEventListener("contextmenu", quiet, true);
  // A list that scrolls under a resting finger is not being pressed.
  const onScroll = () => {
    if (press && !press.opened) release();
  };
  document.addEventListener("scroll", onScroll, {
    capture: true,
    passive: true,
  });

  return () => {
    release();
    source.removeEventListener("touchstart", onStart);
    source.removeEventListener("touchmove", onMove);
    source.removeEventListener("touchend", onEnd);
    source.removeEventListener("touchcancel", onCancel);
    source.removeEventListener("click", quiet, true);
    source.removeEventListener("contextmenu", quiet, true);
    document.removeEventListener("scroll", onScroll, { capture: true });
    if (touchDevice) {
      style.setProperty("-webkit-touch-callout", before.callout);
      style.setProperty("-webkit-user-select", before.select);
      style.removeProperty("user-select");
      style.setProperty("-webkit-user-drag", before.drag);
    }
  };
}

/** Draws the open lift menu. One for the whole app. */
export function LiftMenuHost() {
  const session = useSyncExternalStore(subscribe, () => state.session);
  return createPortal(
    session && <LiftSurface key={session.id} session={session} />,
    document.body,
  );
}

function LiftSurface({ session }: { session: Session }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current!;
    const backdrop = backdropRef.current!;
    const preview = previewRef.current!;
    const menu = menuRef.current!;
    const highlight = highlightRef.current!;
    const { target, rect, items } = session;
    const reduced = prefersReducedMotion();

    // The still copy, with what it took from the page around it.
    const body = document.createElement("div");
    body.className = "lift-menu-preview-body";
    body.appendChild(snapshot(target));
    const plate = session.plate ? document.createElement("div") : null;
    if (plate) {
      plate.className = "lift-menu-plate";
      preview.appendChild(plate);
    }
    preview.appendChild(body);
    const inherited = getComputedStyle(target.parentElement ?? target);
    for (const property of [
      "color",
      "font-family",
      "font-size",
      "font-weight",
      "font-style",
      "line-height",
      "letter-spacing",
      "text-align",
    ])
      preview.style.setProperty(property, inherited.getPropertyValue(property));

    // The part keeps its place unless the menu would leave the screen; a
    // part too tall to share the screen with its menu shrinks.
    const safe = getComputedStyle(root);
    const width = root.clientWidth;
    const top = parseFloat(safe.paddingTop) + TOP_INSET;
    const bottom =
      root.clientHeight - parseFloat(safe.paddingBottom) - BOTTOM_INSET;
    const menuWidth = menu.offsetWidth;
    const menuHeight = menu.offsetHeight;
    const scale = Math.min(
      1,
      Math.max(
        MIN_PREVIEW_SCALE,
        (bottom - top - MENU_GAP - menuHeight) / rect.height,
      ),
    );
    const onLeft = rect.left + rect.width / 2 <= width / 2;
    const w = rect.width * scale;
    const h = rect.height * scale;
    const x = onLeft ? rect.left : rect.right - w;
    const y = Math.max(
      top,
      Math.min(rect.top, bottom - menuHeight - MENU_GAP - h),
    );
    // The menu lines up with the part's edge, on the part's side.
    const menuX = Math.max(
      EDGE,
      Math.min(width - EDGE - menuWidth, onLeft ? x : x + w - menuWidth),
    );
    const menuY = y + h + MENU_GAP;
    // The menu grows out of the part's lower edge, from the point nearest
    // its own middle, and shrinks back into it.
    const growX = (edgeLeft: number, edgeRight: number) =>
      Math.max(edgeLeft, Math.min(edgeRight, menuX + menuWidth / 2)) -
      (menuX + menuWidth / 2);
    const growY = (edgeBottom: number) => edgeBottom - (menuY + menuHeight / 2);

    Object.assign(preview.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    Object.assign(menu.style, { left: `${menuX}px`, top: `${menuY}px` });

    // The original gives way to its copy in one frame.
    for (const animation of target.getAnimations()) animation.cancel();
    const visibility = target.style.visibility;
    target.style.setProperty("visibility","hidden");

    if (reduced) {
      preview.style.transform = `scale(${scale})`;
      for (const part of [backdrop, preview, menu, plate])
        part?.animate(
          { opacity: [0, 1] },
          { duration: 150, easing: EASE_IN_OUT, fill: "both" },
        );
    } else {
      const spring = {
        ...springTiming(
          SPRINGS.lift,
          Math.max(160, Math.hypot(rect.left - x, rect.top - y) + menuHeight),
        ),
        fill: "both" as const,
      };
      const fade = {
        duration: 200,
        easing: EASE_IN_OUT,
        fill: "both" as const,
      };
      backdrop.animate({ opacity: [0, 1] }, fade);
      plate?.animate({ opacity: [0, 1] }, fade);
      preview.animate(
        {
          transform: [
            `translate(${rect.left - x}px, ${rect.top - y}px) scale(1)`,
            `translate(0px, 0px) scale(${scale})`,
          ],
        },
        spring,
      );
      // The press lets go as the part lifts.
      body.animate(
        { transform: [`scale(${session.pressScale})`, "scale(1)"] },
        { duration: 200, easing: EASE_OUT, fill: "both" },
      );
      menu.animate(
        {
          transform: [
            `translate(${growX(rect.left, rect.right)}px, ${growY(rect.bottom)}px) scale(0.01)`,
            "translate(0px, 0px) scale(1)",
          ],
        },
        spring,
      );
      menu.animate(
        { opacity: [0, 1] },
        { duration: 50, easing: "linear", fill: "both" },
      );
    }

    // One highlight follows the finger from row to row.
    let lit: HTMLButtonElement | null = null;
    const rowAt = (px: number, py: number) => {
      if (Number.isNaN(px)) return null;
      const row = document
        .elementFromPoint(px, py)
        ?.closest<HTMLButtonElement>(".lift-menu-item");
      return row && menu.contains(row) && !row.disabled ? row : null;
    };
    const light = (row: HTMLButtonElement | null) => {
      if (row === lit) return;
      lit = row;
      if (!row) {delete highlight.dataset.on; return;}
      // It appears in place, and moves only between rows.
      const moving = "on" in highlight.dataset;
      if (!moving) highlight.style.transition = "none";
      highlight.style.transform = `translateY(${row.offsetTop}px)`;
      highlight.style.height = `${row.offsetHeight}px`;
      if (!moving) {
        void highlight.offsetWidth;
        highlight.style.transition = "";
      }
      highlight.dataset.on = "";
    };

    let closing: Promise<void> | null = null;
    const close: Surface["close"] = (how = "return") => {
      if (closing) return closing;
      light(null);
      // Keep intercepting taps until unmount. After pointerup a touch
      // browser can still dispatch a click to the link under the menu.
      closing = (async () => {
        if (how !== "instant") {
          const out = { duration: reduced ? 120 : 200, easing: EASE_IN_OUT };
          // The part goes back to where its original is now.
          const home =
            how === "return" && !reduced && target.isConnected
              ? target.getBoundingClientRect()
              : null;
          const moves = [retarget(backdrop, { opacity: 0 }, out)];
          if (plate) moves.push(retarget(plate, { opacity: 0 }, out));
          if (home && home.width > 0) {
            moves.push(
              retarget(
                preview,
                {
                  transform: `translate(${home.left - x}px, ${home.top - y}px) scale(${home.width / rect.width})`,
                },
                out,
              ),
              retarget(
                menu,
                {
                  opacity: 0,
                  transform: `translate(${growX(home.left, home.right)}px, ${growY(home.bottom)}px) scale(0.01)`,
                },
                out,
              ),
            );
          } else {
            moves.push(
              retarget(preview, { opacity: 0 }, out),
              retarget(
                menu,
                reduced
                  ? { opacity: 0 }
                  : {
                      opacity: 0,
                      transform: `translate(${growX(x, x + w)}px, ${growY(y + h)}px) scale(0.01)`,
                    },
                out,
              ),
            );
          }
          await settled(moves, out.duration);
        }
        if (state.session === session) setState({ session: null });
      })();
      return closing;
    };

    const select = (row: HTMLButtonElement) => {
      const item = items[Number(row.dataset.index)];
      if (closing || !item || item.type === "separator" || item.disabled)
        return;
      if (item.when === "closed") return void close().then(item.onSelect);
      // The action first: its toast and the closing menu start together.
      item.onSelect();
      void close(item.when === "leaving" ? "fade" : "return");
    };

    // The finger that opened the menu can slide to a row and lift there.
    // It has to move first, so lifting it where it rests chooses nothing,
    // even when the menu has come to rest under it.
    let armed = false;
    // The opening finger's lift may still send a click.
    let deafUntil = Number.POSITIVE_INFINITY;
    const own: Surface = {
      close,
      fingerMoved(px, py) {
        if (
          !armed &&
          Math.hypot(px - session.finger.x, py - session.finger.y) > SLOP
        )
          armed = true;
        if (armed) light(rowAt(px, py));
      },
      fingerLifted(px, py) {
        deafUntil = performance.now() + 350;
        const row = armed ? rowAt(px, py) : null;
        light(null);
        if (row) select(row);
      },
    };
    surface = own;

    // A press inside the menu: it lights the row under it, and its lift
    // chooses that row.
    let held = false;
    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      held = true;
      menu.setPointerCapture(event.pointerId);
      light(rowAt(event.clientX, event.clientY));
    };
    const onPointerMove = (event: PointerEvent) => {
      if (held || event.pointerType === "mouse")
        light(rowAt(event.clientX, event.clientY));
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!held) return;
      held = false;
      const row = rowAt(event.clientX, event.clientY);
      light(null);
      if (row) select(row);
    };
    const onPointerLost = () => {
      held = false;
      light(null);
    };
    menu.addEventListener("pointerdown", onPointerDown);
    menu.addEventListener("pointermove", onPointerMove);
    menu.addEventListener("pointerup", onPointerUp);
    menu.addEventListener("pointercancel", onPointerLost);
    menu.addEventListener("pointerleave", onPointerLost);

    // A key press is a click that no pointer made.
    const onClick = (event: MouseEvent) => {
      if (closing) return;
      const element = event.target as Element;
      if (!menu.contains(element)) {
        if (performance.now() > deafUntil) void close();
        return;
      }
      const row = element.closest<HTMLButtonElement>(".lift-menu-item");
      if (row && event.detail === 0) select(row);
    };
    root.addEventListener("click", onClick);
    // If the opening finger's lift never arrives, a new touch still counts.
    const onRootPointerDown = () => {
      deafUntil = Math.min(deafUntil, 0);
    };
    root.addEventListener("pointerdown", onRootPointerDown);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        return void close();
      }
      const step =
        event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey)
          ? 1
          : event.key === "ArrowUp" || event.key === "Tab"
            ? -1
            : 0;
      if (!step) return;
      event.preventDefault();
      const rows = Array.from(
        menu.querySelectorAll<HTMLButtonElement>(
          ".lift-menu-item:not(:disabled)",
        ),
      );
      const at = rows.indexOf(document.activeElement as HTMLButtonElement);
      rows[(at + step + rows.length) % rows.length]?.focus();
    };
    document.addEventListener("keydown", onKeyDown, true);

    // The layout is for this window; a turned phone starts again.
    const onResize = () => void close("instant");
    window.addEventListener("resize", onResize);
    window.addEventListener("popstate", onResize);

    const focused = document.activeElement;
    menu.focus({ preventScroll: true });

    return () => {
      if (surface === own) surface = null;
      menu.removeEventListener("pointerdown", onPointerDown);
      menu.removeEventListener("pointermove", onPointerMove);
      menu.removeEventListener("pointerup", onPointerUp);
      menu.removeEventListener("pointercancel", onPointerLost);
      menu.removeEventListener("pointerleave", onPointerLost);
      root.removeEventListener("click", onClick);
      root.removeEventListener("pointerdown", onRootPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("popstate", onResize);
      for (const part of [backdrop, preview, menu])
        for (const animation of part.getAnimations()) animation.cancel();
      preview.replaceChildren();
      target.style.setProperty("visibility",visibility);
      if (
        root.contains(document.activeElement) &&
        focused instanceof HTMLElement
      )
        focused.focus({ preventScroll: true });
    };
  }, [session]);

  const icons = session.items.some(
    (item) => item.type !== "separator" && item.icon,
  );
  return (
    <div ref={rootRef} className="lift-menu" data-lift-menu="">
      <div ref={backdropRef} className="lift-menu-backdrop" />
      <div
        ref={previewRef}
        className="lift-menu-preview"
        data-plate={session.plate ? "" : undefined}
        aria-hidden="true"
        inert
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label={session.label}
        tabIndex={-1}
        className="lift-menu-panel"
        data-icons={icons ? "" : undefined}
      >
        <div ref={highlightRef} className="lift-menu-highlight" />
        {session.items.map((item, index) =>
          item.type === "separator" ? (
            // The rows never change while the menu is open: its place is
            // a row's key.
            <div key={index} role="separator" className="lift-menu-separator" />
          ) : (
            <button
              key={index}
              type="button"
              role={item.checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={item.checked}
              disabled={item.disabled}
              data-index={index}
              data-destructive={item.destructive ? "" : undefined}
              className="lift-menu-item"
            >
              {item.icon && (
                <span className="lift-menu-icon" aria-hidden="true">
                  <item.icon />
                </span>
              )}
              <span className="lift-menu-label">{item.label}</span>
              {item.checked && (
                <span className="lift-menu-check" aria-hidden="true">
                  <CheckMark />
                </span>
              )}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
