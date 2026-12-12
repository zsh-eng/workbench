/**
 * React bindings for text-highlighter
 *
 * Provides a React hook for managing text highlights in a container.
 */

// Main hook & shared highlighter swatches
export { useHighlighter } from "./useHighlighter";
export { useSelectionAction } from "./useSelectionAction";
export { InkSwatches } from "./InkSwatches";

// Types
export type {
  SyncableHighlight,
  UseHighlighterOptions,
  UseHighlighterReturn,
} from "./types";
export type { InkSwatch, InkSwatchesProps } from "./InkSwatches";
