import * as stylex from "@stylexjs/stylex";

/**
 * One marker for each component whose children follow its hover or focus.
 * A marker of its own keeps an outer component's hover from showing the
 * children of an inner one. Put the marker on the ancestor
 * (`stylex.props(styles.row, sidebarRow)`) and name it in the child's style
 * (`[stylex.when.ancestor(":hover", sidebarRow)]`).
 */
export const commentCard = stylex.defineMarker();
export const sidebarRow = stylex.defineMarker();
export const sidebarRecentHead = stylex.defineMarker();
export const sidebarToggle = stylex.defineMarker();
export const markdownTable = stylex.defineMarker();
export const threadReply = stylex.defineMarker();
export const paletteBand = stylex.defineMarker();
export const pullRow = stylex.defineMarker();
export const newThreadButton = stylex.defineMarker();
export const columnDivider = stylex.defineMarker();
