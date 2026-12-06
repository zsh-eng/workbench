import { useCallback, useState } from "react";
import type { MedThemeMode } from "@/v2/theme/tokens";

const THEME_STORAGE_KEY = "med:v2-theme";

function readInitialTheme(): MedThemeMode {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
    if (document.documentElement.dataset.theme === "light") return "light";
  } catch {
    /* default dark */
  }
  return "dark";
}

/** The window's theme: the stored choice, else the document's, else Med Dark. */
export function useThemeMode() {
  const [theme, setTheme] = useState<MedThemeMode>(readInitialTheme);

  // The choice is stored here, in the event, not in a state updater: React
  // can run an updater more than once.
  const toggleTheme = useCallback(() => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* The choice lasts for this window. */
    }
  }, [theme]);

  return { theme, toggleTheme };
}
