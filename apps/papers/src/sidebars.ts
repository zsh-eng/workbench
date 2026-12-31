import { useLayoutEffect } from "react";
import { commandKey } from "./ui";

const apple = commandKey === "⌘";
export const sidebarKeys = {
  primary: commandKey + "B",
  secondary: apple ? "⇧⌘B" : "Ctrl Shift B",
};

type Surface = "library" | "reader";
type Sidebars = { primary?: () => void; secondary?: () => void };
const targets: Record<Surface, Sidebars> = { library: {}, reader: {} };

// The library stays mounted behind the reader. The palette and keyboard
// must always address the same visible surface, including during navigation.
export function sidebarCommands() {
  return targets[location.hash.startsWith("#/paper/") ? "reader" : "library"];
}

export function useSidebars(surface: Surface, primary?: () => void, secondary?: () => void) {
  useLayoutEffect(() => {
    targets[surface] = { primary, secondary };
    return () => {
      targets[surface] = {};
    };
  }, [surface, primary, secondary]);
}

// Capture before CodeMirror and Vim. On Mac, Control-B remains a Vim motion.
export function sidebarKey(event: KeyboardEvent) {
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (
    !mod ||
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.key.toLowerCase() !== "b" ||
    document.querySelector("dialog[open]")
  )
    return;
  const actions = sidebarCommands();
  const action = event.shiftKey ? actions.secondary : actions.primary;
  if (!action) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) action();
}
