// Classic Med registers its themes with Pierre in this module. v2's two
// themes are classic's Codex Dark and Codex Light, which v2's tokens copy, so
// v2's code has their syntax colours.
import { HIGHLIGHTER } from "@/web/pierre-theme";

/** Pierre's themes for v2's two themes. A view says which one it is in (`useScopeTheme`). */
export const CODE_THEMES = { dark: "med-codex-dark", light: "med-codex-light" } as const;
/** Pierre's highlighter, the same as classic Med's: code reads the same in both. */
export const CODE_HIGHLIGHTER = HIGHLIGHTER;
