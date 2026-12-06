// How a dashboard page lays out: its panels on a grid of twelve columns, and
// its list of dashboards by where each lives, as classic Med's Dashboards
// page does. No React or DOM.

/** How wide the grid is, from its width in pixels. */
export type GridSize = "wide" | "medium" | "narrow" | "tiny";

export const gridSizeOf = (width: number): GridSize =>
  width < 400 ? "tiny" : width < 720 ? "narrow" : width < 1080 ? "medium" : "wide";

/**
 * The columns that a panel of `width` takes on a grid of `size`. On a
 * middling grid a quarter or a third takes half, and a panel wider than half
 * takes the row, so no row ends in a gap that no panel fits. On a narrow one,
 * two stats share a row and every other panel takes it. On a tiny one, every
 * panel takes the row.
 */
export function panelColumns(width: number, stat: boolean, size: GridSize) {
  if (size === "tiny") return 1;
  if (size === "narrow") return stat && width <= 6 ? 6 : 12;
  if (size === "medium" && width <= 4) return 6;
  if (size === "medium" && width > 6) return 12;
  return width;
}

/** A dashboard's size in words: "3 panels · 2 views". */
export function panelFacts(panels: number, views: number) {
  return `${panels} panel${panels === 1 ? "" : "s"}${views > 1 ? ` · ${views} views` : ""}`;
}

/** Entries by the place they live in, in the order the places first come. */
export function groupsOf<Entry extends { readonly where: string }>(entries: readonly Entry[]) {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) groups.set(entry.where, [...(groups.get(entry.where) ?? []), entry]);
  return [...groups];
}
