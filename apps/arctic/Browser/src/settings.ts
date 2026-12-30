import { isTabletScreen, widthClass } from "@workbench/elements/size-class";
import { useSyncExternalStore } from "react";

/**
 * Display and reading settings, kept per browser as Reader keeps its own.
 * A theme is a pair of palettes; the appearance picks the light or dark one.
 * public/appearance.js applies the theme before the first paint.
 */
export type Settings = {
  appearance: "system" | "light" | "dark";
  theme: "arctic" | "flexoki" | "night";
  font: "sans" | "serif" | "book";
  size: number;
  spacing: "tight" | "normal" | "loose";
  width: "narrow" | "normal" | "wide";
  align: "left" | "justify";
  autoHide: boolean;
  layout: "cards" | "list" | "magazine";
  /** Download every saved text after each sync. */
  offline: boolean;
};

const DEFAULT_SETTINGS: Settings = {
  appearance: "system",
  theme: "arctic",
  // Med's type: Geist, ragged right, at every width. A serif is a choice in
  // the Aa panel and Settings.
  font: "sans",
  size: 18,
  spacing: "normal",
  width: "normal",
  align: "left",
  autoHide: true,
  // A phone shows more of the library as a list; a tablet, such as an
  // iPad, shows each link's picture (docs/MAGAZINE.md). The shared size
  // classes decide (@workbench/elements/size-class).
  layout:
    widthClass() === "compact"
      ? "list"
      : isTabletScreen()
        ? "magazine"
        : "cards",
  offline: false,
};

export const SIZES = { min: 15, max: 28 };

export const FONTS: Record<Settings["font"], { label: string; stack: string }> =
  {
    sans: { label: "Sans", stack: "var(--ui)" },
    serif: {
      label: "Serif",
      stack: 'ui-serif, "New York", Charter, Georgia, serif',
    },
    book: {
      label: "Book",
      stack:
        '"Iowan Old Style", "Sitka Text", Palatino, "Book Antiqua", Georgia, serif',
    },
  };
const SPACING = { tight: 1.45, normal: 1.62, loose: 1.8 };
const WIDTHS = { narrow: 560, normal: 640, wide: 760 };

const KEY = "arctic:settings";
/**
 * Saved settings hold every field, so a browser that changed one setting
 * kept the type defaults of its day too. Version 2 brought Med's type; older
 * saves give up their type fields, so the new defaults apply.
 */
const VERSION = 2;
const TYPE_FIELDS = ["font", "size", "spacing", "width", "align"] as const;
const listeners = new Set<() => void>();
// An embedded toolbar must not touch publisher storage or change its theme.
const embedded = import.meta.env.VITE_ARCTIC_OVERLAY === "true";
let current = embedded ? { ...DEFAULT_SETTINGS } : read();
const dark = matchMedia("(prefers-color-scheme: dark)");

function read(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (saved.version !== VERSION)
      for (const field of TYPE_FIELDS) delete saved[field];
    const settings = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(settings) as (keyof Settings)[])
      if (typeof saved[key] === typeof settings[key])
        Object.assign(settings, { [key]: saved[key] });
    settings.size = Math.min(SIZES.max, Math.max(SIZES.min, settings.size));
    return settings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function getSettings() {
  return current;
}

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...current, version: VERSION }));
  } catch {
    /* Storage is blocked: the change lasts until the page closes. */
  }
  applySettings();
  listeners.forEach((listener) => listener());
}

export function useSettings() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

/** Sets the theme and the reading type on the page. */
export function applySettings() {
  const root = document.documentElement;
  const mode =
    current.appearance === "system"
      ? dark.matches
        ? "dark"
        : "light"
      : current.appearance;
  root.dataset.theme = current.theme;
  root.dataset.mode = mode;
  root.style.setProperty("--reading-font", FONTS[current.font].stack);
  root.dataset.readingFont = current.font;
  root.style.setProperty("--reading-size", `${current.size}px`);
  root.style.setProperty("--reading-leading", String(SPACING[current.spacing]));
  root.style.setProperty("--measure", `${WIDTHS[current.width]}px`);
  root.dataset.align = current.align;
  // The browser and the installed app match the page's background.
  const background = getComputedStyle(root).getPropertyValue("--bg").trim();
  for (const meta of document.querySelectorAll('meta[name="theme-color"]'))
    meta.setAttribute("content", background);
}

dark.addEventListener("change", () => {
  if (!embedded && current.appearance === "system") applySettings();
});
// Another tab changed the settings.
window.addEventListener("storage", (event) => {
  if (embedded || event.key !== KEY) return;
  current = read();
  applySettings();
  listeners.forEach((listener) => listener());
});
