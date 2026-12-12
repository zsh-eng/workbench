/**
 * Live selection capture for selection-toolbar actions (Highlight, Copy, Note).
 *
 * Selection toolbars usually open and reposition after a short debounce so
 * they do not jitter while the user drags a mouse or touch handle. That
 * cached UI state can lag behind the browser's live Selection (for example
 * after a touch-handle adjustment, Shift+Arrow, or a quick tap inside the
 * debounce window). Conversely, on mobile WebKit a tap on a toolbar button
 * can collapse the Selection between `pointerdown` and `click`.
 *
 * `createSelectionActionCapture` resolves both races:
 * - On capture-phase `pointerdown` inside `toolsSelector`, it reads the live
 *   Selection before the browser's default tap action can alter or clear it.
 * - On `take()` (called inside `click` or keyboard handlers), it returns and
 *   consumes that captured reading, or reads the live Selection directly when
 *   no press preceded the action.
 * - A press lasts until the click it ends in (bubble-phase `click` on the
 *   document), or is forgotten on `pointercancel`, `keydown`, or a press
 *   outside `toolsSelector`.
 */

/** Returns the active non-collapsed DOM selection range, or null. */
export function getSelectedRange(doc: Document = document): Range | null {
  const selection = doc.defaultView?.getSelection() ?? doc.getSelection?.();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  return selection.getRangeAt(0);
}

export interface SelectionActionCaptureOptions<T> {
  /** CSS selector matching the selection toolbar/tools container(s). */
  toolsSelector: string;
  /** Reads a live DOM selection Range into the value an action needs. */
  read: (range: Range | null) => T | null;
  /** Document to listen on (defaults to global `document`). */
  doc?: Document;
}

export interface SelectionActionCapture<T> {
  /** Returns and consumes the pointerdown reading, else reads the live selection. */
  take: () => T | null;
  /** Forgets any pending pointerdown reading without consuming it. */
  clear: () => void;
  /** Removes all document event listeners. */
  destroy: () => void;
}

export function createSelectionActionCapture<T>(
  options: SelectionActionCaptureOptions<T>,
): SelectionActionCapture<T> {
  const { toolsSelector, read, doc = document } = options;
  let press: { value: T | null } | null = null;

  const handlePress = (event: PointerEvent) => {
    const target =
      event.target instanceof Element
        ? event.target
        : event.target instanceof Node
          ? event.target.parentElement
          : null;
    press = target?.closest(toolsSelector)
      ? { value: read(getSelectedRange(doc)) }
      : null;
  };

  const forgetPress = () => {
    press = null;
  };

  // Capture phase so handlers that call stopPropagation() cannot hide presses.
  doc.addEventListener("pointerdown", handlePress, true);
  doc.addEventListener("pointercancel", forgetPress, true);
  doc.addEventListener("keydown", forgetPress, true);
  // Bubble phase runs after framework handlers (e.g. React on root or body portals).
  doc.addEventListener("click", forgetPress);

  return {
    take: () => {
      const captured = press;
      press = null;
      return captured ? captured.value : read(getSelectedRange(doc));
    },
    clear: forgetPress,
    destroy: () => {
      press = null;
      doc.removeEventListener("pointerdown", handlePress, true);
      doc.removeEventListener("pointercancel", forgetPress, true);
      doc.removeEventListener("keydown", forgetPress, true);
      doc.removeEventListener("click", forgetPress);
    },
  };
}
