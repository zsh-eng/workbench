import { PRESS } from "@/lib/motion";

export type Press = keyof typeof PRESS | "ink" | "fade";

const running = new WeakMap<Element, Animation>();

/** The native control owns activation and focus. Only its inner face moves. */
function compress(button: HTMLElement, reduced: boolean) {
  const kind = button.dataset.press as Press;
  const face =
    button.querySelector(":scope > [data-press-face]") ??
    (kind === "compact" ? button.querySelector(":scope > svg") : null);
  const moves = !reduced && face && kind !== "ink" && kind !== "fade";
  const target = moves ? face : button;
  const preset = moves ? PRESS[kind] : PRESS.compact;
  const property = moves ? "scale" : kind === "ink" ? "backgroundColor" : "opacity";
  const pressed = moves
    ? String(preset.scale)
    : kind === "ink"
      ? "color-mix(in srgb, var(--foreground) 8%, transparent)"
      : "0.68";
  const previous = running.get(target);
  const start = previous ? { [property]: getComputedStyle(target)[property] } : {};
  previous?.cancel();
  const end = { [property]: pressed };
  const down = target.animate([start, end], {
    ...preset.down,
    duration: reduced ? 0 : preset.down.duration,
    fill: "forwards",
  });
  running.set(target, down);

  return (cancel: boolean) => {
    const release = () => {
      if (running.get(target) !== down) return;
      down.cancel();
      if (cancel || reduced || !target.isConnected) {
        running.delete(target);
        return;
      }
      const up = target.animate([end, {}], preset.release);
      running.set(target, up);
      up.onfinish = () => {
        if (running.get(target) === up) running.delete(target);
      };
    };
    // A quick tap can finish its dip after click. A replacement press wins.
    if (!cancel && !reduced && down.playState !== "finished") down.onfinish = release;
    else release();
  };
}

/** One listener pair also covers portals and long virtual lists. Observe
 * gestures without capturing the pointer, changing focus or blocking scroll. */
export function installPressFeedback() {
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let cancel: (() => void) | undefined;

  function begin(event: PointerEvent | KeyboardEvent) {
    const pointer = "pointerId" in event;
    if (
      pointer
        ? !event.isPrimary || event.button !== 0
        : event.repeat || (event.key !== " " && event.key !== "Enter")
    )
      return;
    const button =
      event.target instanceof Element && event.target.closest<HTMLElement>("[data-press]");
    cancel?.();
    if (!button || button.matches(":disabled, [aria-disabled=true]")) return;
    const release = compress(button, motion.matches);
    const controller = new AbortController();
    const options = { capture: true, passive: true, signal: controller.signal };
    function finish(aborted: boolean) {
      controller.abort();
      cancel = undefined;
      release(aborted);
    }
    cancel = () => finish(true);
    // Capturing blur here also sees the previously focused control blur
    // when a mouse press gives this button focus.
    window.addEventListener("blur", cancel, { signal: controller.signal });
    window.addEventListener("scroll", cancel, options);
    motion.addEventListener("change", cancel, options);
    if (pointer) {
      const id = event.pointerId;
      const outside = (e: PointerEvent) =>
        !button.contains(document.elementFromPoint(e.clientX, e.clientY));
      window.addEventListener(
        "pointermove",
        (e) => {
          if (e.pointerId === id && outside(e)) finish(true);
        },
        options,
      );
      window.addEventListener(
        "pointerup",
        (e) => {
          if (e.pointerId === id) finish(outside(e));
        },
        options,
      );
      window.addEventListener(
        "pointercancel",
        (e) => {
          if (e.pointerId === id) finish(true);
        },
        options,
      );
    } else {
      button.addEventListener("blur", cancel, options);
      window.addEventListener(
        "keyup",
        (e) => {
          if (e.key === event.key) finish(false);
        },
        options,
      );
    }
  }
  document.addEventListener("pointerdown", begin, true);
  document.addEventListener("keydown", begin, true);
  return () => {
    cancel?.();
    document.removeEventListener("pointerdown", begin, true);
    document.removeEventListener("keydown", begin, true);
  };
}
