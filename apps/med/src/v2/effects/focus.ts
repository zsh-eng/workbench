// Ref callbacks for focus. An element that is drawn only while it is needed
// (a reply field, a rename field, a menu) takes the focus when it mounts:
// `<input ref={focusOnMount} />`. No effect watches the state that drew it.

/** The element takes the focus when it mounts. */
export function focusOnMount(node: HTMLElement | null) {
  node?.focus();
}

/**
 * The element takes the focus when it mounts or, when its place is not drawn
 * yet, as soon as it is: a part of a custom element is in a slot, and the
 * element makes the slot after React attaches the ref (a comment under a line
 * of a Pierre diff). The slot is there when React's commit ends, or at the
 * latest in the next frame.
 */
export function focusWhenShown(node: HTMLElement | null) {
  if (!node) return;
  node.focus();
  if (document.activeElement === node) return;
  let gone = false;
  let frame = 0;
  queueMicrotask(() => {
    if (gone) return;
    node.focus();
    if (document.activeElement !== node) frame = requestAnimationFrame(() => node.focus());
  });
  return () => {
    gone = true;
    cancelAnimationFrame(frame);
  };
}

/** The field takes the focus when it mounts, with its text selected. */
export function focusAndSelectOnMount(node: HTMLInputElement | null) {
  node?.focus();
  node?.select();
}

/**
 * The element takes the focus when it mounts and, when it leaves, gives it
 * back to the element that had it: a dialog's field.
 */
export function focusWhileMounted(node: HTMLElement | null) {
  if (!node) return;
  const before = document.activeElement;
  node.focus({ preventScroll: true });
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  };
}

/**
 * The field takes the focus when it mounts, with its text selected. When it
 * leaves and the focus is still with it or beside it (a bar's field and the
 * bar's buttons), the element that had the focus gets it back.
 */
export function focusAndSelectWhileMounted(node: HTMLInputElement | null) {
  if (!node) return;
  const before = document.activeElement;
  node.focus();
  node.select();
  return () => {
    const now = document.activeElement;
    const here = !now || now === document.body || Boolean(node.parentElement?.contains(now));
    // The page stays where the reader has it: the element can be far from there.
    if (here && before instanceof HTMLElement && before.isConnected)
      before.focus({ preventScroll: true });
  };
}

/** The element scrolls into view when it mounts: the selected row of a list. */
export function scrollIntoViewOnMount(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

/** The sidebar and the workspace each own one of the two toggle buttons.
 * Keep the tab stop when the pressed button leaves with its parent. */
export function focusSidebarToggle() {
  requestAnimationFrame(() => {
    if (document.activeElement === document.body)
      document
        .querySelector<HTMLElement>('[data-slot="sidebar-toggle"]')
        ?.focus({ preventScroll: true });
  });
}
