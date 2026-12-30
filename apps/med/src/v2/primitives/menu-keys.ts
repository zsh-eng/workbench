import type { KeyboardEvent } from "react";
import { composing } from "@/v2/effects/keyboard";

const item = '[role="menuitem"]:not(:disabled)';

export function focusMenu(menu: HTMLElement | null) {
  menu?.querySelector<HTMLElement>(item)?.focus({ preventScroll: true });
}

/** Menus own their keys. Tab leaves from the trigger, Escape returns to it. */
export function menuKey(event: KeyboardEvent<HTMLElement>, close: () => void) {
  event.stopPropagation();
  if (composing(event.nativeEvent) || event.defaultPrevented) return true;
  if (event.key === "Escape" || event.key === "Tab") {
    if (event.key === "Escape") event.preventDefault();
    close();
    return true;
  }
  if (event.metaKey || event.altKey || event.ctrlKey) return true;
  // Holding a key must not also confirm a destructive action.
  if (event.repeat && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    return true;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
  event.preventDefault();
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(item));
  const at = items.findIndex((node) => node === document.activeElement);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
  return true;
}
