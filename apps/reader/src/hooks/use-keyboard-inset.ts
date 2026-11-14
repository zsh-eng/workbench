import { useEffect } from "react";

/**
 * How far the on-screen keyboard reaches up the window, in CSS pixels.
 * Chrome on Android (since 108) and Safari shrink only the visual viewport
 * for the keyboard: the window keeps its height, and what the visual
 * viewport lost below its foot is the keyboard. A pinch zoom shrinks the
 * visual viewport too, so a zoomed page reports none.
 */
export function keyboardInset(viewport: VisualViewport): number {
  if (Math.abs(viewport.scale - 1) > 0.01) return 0;
  return Math.max(
    0,
    Math.round(window.innerHeight - viewport.height - viewport.offsetTop),
  );
}

function isTextField(element: Element | null): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement &&
      !["button", "checkbox", "radio", "range", "submit"].includes(
        element.type,
      )) ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

/**
 * Keeps `--keyboard-inset` on `element` at the keyboard's height while a
 * text field inside it has focus, and at 0 otherwise, so a panel fixed to
 * the window's foot can lift its own foot above the keyboard. Without a
 * keyboard, as on a desktop, it stays 0.
 */
export function useKeyboardInset(element: HTMLElement | null): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!element || !viewport) return;
    const update = () => {
      const typing =
        element.contains(document.activeElement) &&
        isTextField(document.activeElement);
      element.style.setProperty(
        "--keyboard-inset",
        `${typing ? keyboardInset(viewport) : 0}px`,
      );
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    element.addEventListener("focusin", update);
    element.addEventListener("focusout", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      element.removeEventListener("focusin", update);
      element.removeEventListener("focusout", update);
      element.style.removeProperty("--keyboard-inset");
    };
  }, [element]);
}
