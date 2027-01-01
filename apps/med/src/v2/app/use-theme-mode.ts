import { useSyncExternalStore } from "react";
import { themeController } from "@/web/themes";
import type { MedThemeMode } from "@/v2/theme/tokens";

export type ThemeChoice = "system" | MedThemeMode;
export const themes = [
  { value: "system", label: "System", icon: "settings" },
  { value: "light", label: "Codex Light", icon: "sun" },
  { value: "dark", label: "Codex Dark", icon: "moon" },
] as const;
const key = "med:v2-theme";
function read(): ThemeChoice {
  try {
    const value = localStorage.getItem(key);
    if (value === "light" || value === "dark") return value;
  } catch {
    /* Private storage can be unavailable. */
  }
  return "system";
}

const system =
  typeof window === "undefined" ? undefined : window.matchMedia("(prefers-color-scheme: dark)");
const current = (choice: ThemeChoice): MedThemeMode =>
  choice === "system" ? (system?.matches ? "dark" : "light") : choice;
const listeners = new Set<() => void>();
const initial = read();
let snapshot = { choice: initial, theme: current(initial) };

function update(choice: ThemeChoice) {
  const theme = current(choice);
  themeController.preview(theme === "light" ? "codex-light" : "codex-dark");
  if (choice === snapshot.choice && theme === snapshot.theme) return;
  snapshot = { choice, theme };
  for (const notify of listeners) notify();
}

/** Installed once at document startup, including standalone file windows. */
export function watchWindowTheme() {
  update(read());
  system?.addEventListener("change", () => {
    if (snapshot.choice === "system") update("system");
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) update(read());
  });
}

function setTheme(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(key);
    else localStorage.setItem(key, choice);
  } catch {
    /* The choice lasts for this window. */
  }
  update(choice);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useThemeMode() {
  return { ...useSyncExternalStore(subscribe, () => snapshot), setTheme };
}
