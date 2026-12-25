import { createContext, useEffect, type RefObject } from "react";

/** On a dashboard: each panel is outlined on the page and fills its row's
 * height, its tools sit in its header, and the page names the sources once
 * (DashboardsPage.tsx), so a panel's footer would only repeat them. In a
 * reply, a chart stays a card in the prose, with its source below it. */
export const OnBoard = createContext(false);

function isEditableEvent(event: KeyboardEvent): boolean {
  for (const node of event.composedPath()) {
    if (!(node instanceof Element)) continue;
    if (node instanceof HTMLElement && node.isContentEditable) return true;
    const tag = node.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (node.classList.contains("cm-editor")) return true;
  }
  return false;
}

function isVisibleInteractive(element: Element): boolean {
  if (element.getClientRects().length === 0) return false;
  if (element.closest("[inert]")) return false;
  const { visibility } = getComputedStyle(element);
  return visibility !== "hidden" && visibility !== "collapse";
}

function visibleCount(selector: string): number {
  let count = 0;
  for (const element of document.querySelectorAll(selector)) {
    // The persistent Threads list is part of the window, not an open menu.
    if (!element.matches('[data-slot="thread-list"]') && isVisibleInteractive(element)) count++;
  }
  return count;
}

/**
 * Grafana-style `v` shortcut for a dashboard panel: while the pointer rests on
 * the panel (or keyboard focus is inside it when no panel is hovered), pressing
 * `v` toggles that panel full screen.
 */
export function usePanelViewShortcut(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  open: boolean,
  setOpen: (next: boolean) => void,
) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.key !== "v"
      )
        return;
      if (isEditableEvent(event)) return;
      if (open) {
        // Leave menus, listboxes, or stacked modals (e.g. Inspect, Command Palette) alone.
        if (visibleCount('[role="menu"], [role="listbox"]') > 0) return;
        if (visibleCount('[role="dialog"], [role="alertdialog"]') > 1) return;
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (
        visibleCount('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') > 0
      )
        return;
      const element = ref.current;
      if (!element || !isVisibleInteractive(element)) return;
      const grid = element.closest("[data-dashboard-grid]");
      const hovered = grid?.querySelector(":scope > [data-dashboard-panel]:hover");
      const targeted = hovered
        ? hovered.contains(element)
        : element.matches(":hover") || element.contains(document.activeElement);
      if (!targeted) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ref, enabled, open, setOpen]);
}
