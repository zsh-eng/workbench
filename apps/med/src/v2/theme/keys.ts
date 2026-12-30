// Share the spelling of a key with Classic. A chord uses "Mod+Shift+B";
// the few original controls and design fixtures also accept "⌘⇧B".
import {
  keyLabel,
  keyWords,
  normalizeKey,
  platform,
  splitLegacyKeys,
  type Platform,
} from "@/web/data/keys";

export function chordKeys(chord: string) {
  return (chord.includes("+") ? chord.split("+") : splitLegacyKeys(chord)).map(normalizeKey);
}

export function ariaKeys(chord: string, system: Platform = platform) {
  const names: Record<string, string> = {
    Mod: system === "mac" ? "Meta" : "Control",
    Ctrl: "Control",
    Esc: "Escape",
    Up: "ArrowUp",
    Down: "ArrowDown",
    Left: "ArrowLeft",
    Right: "ArrowRight",
  };
  return chordKeys(chord)
    .map((key) => names[key] ?? key)
    .join("+");
}

export function spokenKeys(chord: string) {
  return chordKeys(chord)
    .map((key) => (/^[A-Z]$/.test(key) ? key : keyWords(key)))
    .join(" ");
}

/** Control on macOS belongs to text editing (e.g. Control+K deletes to end of line). */
export function primaryKey(event: { metaKey: boolean; ctrlKey: boolean }) {
  // Preserve Control + Command + F for macOS fullscreen.
  return event.metaKey ? !event.ctrlKey : event.ctrlKey && platform !== "mac";
}

export { keyLabel };
