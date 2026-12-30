import { useCallback, useState } from "react";
import { themeController } from "@/web/themes";
import type { MedThemeMode } from "@/v2/theme/tokens";

const THEME_STORAGE_KEY = "med:v2-theme";

export function readInitialTheme(): MedThemeMode {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
    if (document.documentElement.dataset.theme === "light") return "light";
  } catch {
    /* default dark */
  }
  return "dark";
}

/** Chrome paints the native controls from the document theme. Keep them,
 * portal menus and dashboard charts in the same palette as the window.
 * Preview changes this document only, leaving Classic's saved theme alone. */
export function applyWindowTheme(theme: MedThemeMode) {
  themeController.preview(theme === "light" ? "codex-light" : "codex-dark");
}

/** The window's theme: the stored choice, else the document's, else Med Dark. */
export function useThemeMode() {
  const [theme, setTheme] = useState<MedThemeMode>(readInitialTheme);

  // The choice is stored here, in the event, not in a state updater: React
  // can run an updater more than once.
  const toggleTheme = useCallback(() => {
    const next = theme === "dark" ? "light" : "dark";
    applyWindowTheme(next);
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* The choice lasts for this window. */
    }
  }, [theme]);

  return { theme, toggleTheme };
}
