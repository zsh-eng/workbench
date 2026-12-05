// Ref callbacks for focus. An element that is drawn only while it is needed
// (a reply field, a rename field, a menu) takes the focus when it mounts:
// `<input ref={focusOnMount} />`. No effect watches the state that drew it.

/** The element takes the focus when it mounts. */
export function focusOnMount(node: HTMLElement | null) {
  node?.focus();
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
  node.focus();
  return () => {
    if (before instanceof HTMLElement && before.isConnected) before.focus();
  };
}

/** The element scrolls into view when it mounts: the selected row of a list. */
export function scrollIntoViewOnMount(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}
