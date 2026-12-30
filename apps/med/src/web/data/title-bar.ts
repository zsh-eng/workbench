import { useSyncExternalStore } from "react";

/**
 * The installed app's title bar. The manifest lets the page draw there
 * (window-controls-overlay): when the reader hides the title bar, only the
 * window controls stay, over the page. The root then has
 * data-titlebar="overlay", and TitleRow.css reads the free area from env().
 */
interface ControlsOverlay extends EventTarget {
  readonly visible: boolean;
}

const root = () => document.documentElement;

export function watchTitleBar() {
  const overlay = (navigator as Navigator & { windowControlsOverlay?: ControlsOverlay })
    .windowControlsOverlay;
  if (!overlay) return;
  const update = () => {
    // Geometry changes on every resize frame. CSS reads the insets directly,
    // so only change the attribute when the overlay itself comes or goes.
    const html = root();
    if (overlay.visible === (html.dataset.titlebar === "overlay")) return;
    if (overlay.visible) html.dataset.titlebar = "overlay";
    else delete html.dataset.titlebar;
  };
  overlay.addEventListener("geometrychange", update);
  update();
}

const subscribe = (listener: () => void) => {
  const observer = new MutationObserver(listener);
  observer.observe(root(), { attributes: true, attributeFilter: ["data-titlebar"] });
  return () => observer.disconnect();
};

/** Whether the page draws the title bar, beside the window controls. */
export const useTitleBarOverlay = () =>
  useSyncExternalStore(
    subscribe,
    () => root().dataset.titlebar === "overlay",
    () => false,
  );

/** Whether Med runs as the installed app, in its own window. */
export const isInstalledApp = () =>
  typeof matchMedia === "function" &&
  matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)").matches;

/**
 * New thread's keys: ⌘N in the installed app, whose window gives the page
 * every key; ⌥N in a browser tab, which keeps ⌘N for a new window. Both work
 * where the page gets them.
 */
export const newThreadKeys = () => (isInstalledApp() ? "Mod+N" : "Alt+N");
