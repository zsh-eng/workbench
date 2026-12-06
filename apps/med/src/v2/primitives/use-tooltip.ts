import { useEffect, useState } from "react";

/** The tooltip that shows now, and where. Distances are from the window's edges. */
export interface Tip {
  label: string;
  /** The keys that do the same, as the control gives them ("⌘K"). */
  keys?: string;
  /** Below the control, or above it near the window's foot. */
  top: number | null;
  bottom: number | null;
  /** Centred on the control, or held to its edge near a side of the window. */
  left: number | null;
  right: number | null;
  centred: boolean;
  /** No fade: it follows another tooltip, or a key gave the control the focus. */
  instant: boolean;
}

/** The pointer rests this long on a control before its tooltip opens. */
const REST_MS = 150;
/** The tooltip stays this long after the pointer leaves, so a move to the next control keeps it. */
const CLOSE_MS = 60;
/** After a tooltip closed, the next one opens at once for this long. */
const GROUP_MS = 500;
const GAP = 6;
/** Nearer than this to a side of the window, the tooltip holds to the control's edge. */
const EDGE = 130;

// The nearest control with a tooltip, also from inside a shadow root: the
// control beside a line's number of a Pierre diff is in one.
const triggerOf = (event: Event) => {
  for (const node of event.composedPath())
    if (node instanceof Element && node.hasAttribute("data-tooltip")) return node;
  return null;
};

/** Whether the control, or a part of it, cuts its text. */
const isClipped = (trigger: Element) =>
  [trigger, ...trigger.querySelectorAll("*")].some(
    (part) => part.scrollWidth > part.clientWidth + 1,
  );

const read = (trigger: Element, instant: boolean): Tip | null => {
  const label = trigger.getAttribute("data-tooltip");
  if (!label) return null;
  // A name that fits needs no tooltip.
  if (trigger.getAttribute("data-tooltip-when") === "clipped" && !isClipped(trigger)) return null;
  const box = trigger.getBoundingClientRect();
  const centre = box.left + box.width / 2;
  const above = box.bottom > window.innerHeight - 64;
  return {
    label,
    keys: trigger.getAttribute("data-tooltip-keys") ?? undefined,
    top: above ? null : box.bottom + GAP,
    bottom: above ? window.innerHeight - box.top + GAP : null,
    left: centre > window.innerWidth - EDGE ? null : centre < EDGE ? box.left : centre,
    right: centre > window.innerWidth - EDGE ? window.innerWidth - box.right : null,
    centred: centre >= EDGE && centre <= window.innerWidth - EDGE,
    instant,
  };
};

/**
 * The window's one tooltip. It follows the pointer and the keyboard focus
 * over controls with `tooltip()` attributes: it opens when the pointer rests
 * on a control, at once while another tooltip shows or just closed, and at
 * once on keyboard focus. A press, a key or a scroll closes it, and the place
 * of a pressed control shows none until the pointer leaves it.
 */
export function useTooltip(): Tip | null {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let hovered: Element | null = null;
    let focused: Element | null = null;
    let shown: Element | null = null;
    // After a press, the place of the pressed control shows no tooltip until
    // the pointer leaves it, also when another control took that place.
    let quiet: DOMRect | null = null;
    let groupUntil = 0;
    let restTimer: ReturnType<typeof setTimeout> | undefined;
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    const show = (trigger: Element, instant: boolean) => {
      clearTimeout(restTimer);
      clearTimeout(closeTimer);
      if (!trigger.isConnected) return;
      const next = read(trigger, instant);
      shown = next ? trigger : null;
      setTip(next);
    };
    const hide = () => {
      clearTimeout(restTimer);
      clearTimeout(closeTimer);
      if (!shown) return;
      shown = null;
      groupUntil = performance.now() + GROUP_MS;
      setTip(null);
    };
    // The pointer is in a shadow root. A move from one element to another in
    // the same root gives no `pointerover` out of it, so there the tooltip
    // follows the pointer's moves.
    let inShadow = false;
    const follow = (event: PointerEvent) => {
      const trigger = triggerOf(event);
      if (quiet) {
        const inside =
          event.clientX >= quiet.left &&
          event.clientX <= quiet.right &&
          event.clientY >= quiet.top &&
          event.clientY <= quiet.bottom;
        if (inside) {
          hovered = trigger;
          return;
        }
        quiet = null;
      }
      if (trigger === hovered) return;
      hovered = trigger;
      clearTimeout(restTimer);
      if (!trigger) {
        // A tooltip that a key opened stays while its control has the focus.
        if (shown && shown !== focused) closeTimer = setTimeout(hide, CLOSE_MS);
        return;
      }
      if (shown || performance.now() < groupUntil) show(trigger, true);
      else restTimer = setTimeout(() => show(trigger, false), REST_MS);
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      inShadow = event.composedPath().some((node) => node instanceof ShadowRoot);
      follow(event);
    };
    const move = (event: PointerEvent) => {
      if (inShadow && event.pointerType !== "touch") follow(event);
    };
    const out = (event: PointerEvent) => {
      // The pointer left the window.
      if (event.relatedTarget) return;
      hovered = null;
      quiet = null;
      hide();
    };
    const press = (event: PointerEvent) => {
      quiet = triggerOf(event)?.getBoundingClientRect() ?? null;
      hide();
      // A press starts no group of tooltips.
      groupUntil = 0;
    };
    const focus = (event: FocusEvent) => {
      focused = triggerOf(event);
      if (focused && focused.matches(":focus-visible")) show(focused, true);
    };
    const blur = () => {
      if (shown && shown === focused) hide();
      focused = null;
    };
    const options = { capture: true, passive: true } as const;
    const listeners = [
      ["pointerover", over],
      ["pointermove", move],
      ["pointerout", out],
      ["pointerdown", press],
      ["focusin", focus],
      ["focusout", blur],
      ["keydown", hide],
      ["scroll", hide],
    ] as const;
    for (const [type, listener] of listeners)
      document.addEventListener(type, listener as EventListener, options);
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(restTimer);
      clearTimeout(closeTimer);
      for (const [type, listener] of listeners)
        document.removeEventListener(type, listener as EventListener, options);
      window.removeEventListener("blur", hide);
    };
  }, []);
  return tip;
}
