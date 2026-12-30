import { binding, commands, validateChord } from "../shell/commands";

// Native menus intercept Command/Ctrl before the web view gets keydown.
// Publish only printable command equivalents. Function, navigation and
// unmodified keys continue through the platform's normal keyboard handling.
export function syncNativeBindings(keymap: Record<string, string>) {
  const native = window.damaiNative;
  if (!native?.setBindings) return;
  const active = new Set<string>();
  const bindings = [];
  for (const { id, name } of commands) {
    const chord = binding({ keymap }, id);
    if (
      !chord ||
      !/^Mod\+(?:Alt\+)?(?:Shift\+)?[!-~]$/.test(chord) ||
      !validateChord(chord) ||
      active.has(chord)
    )
      continue;
    active.add(chord);
    bindings.push({ id, title: name, chord });
  }

  // A key can arrive after a rebind. Replay the chord, never the old command
  // ID, through the normal recorder, modal and editor key handlers.
  const apple = /Mac|iPad|iPhone/.test(navigator.platform);
  function shortcut(event: Event) {
    const chord = (event as CustomEvent<string>).detail;
    if (!active.has(chord)) return;
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: chord.slice(-1),
        metaKey: apple,
        ctrlKey: !apple,
        altKey: chord.includes("+Alt+"),
        shiftKey: chord.includes("+Shift+"),
      }),
    );
  }
  window.addEventListener("damai:shortcut", shortcut);
  void native.setBindings(bindings).catch((error) => {
    console.warn("Couldn’t update the native shortcut list.", error);
  });
  return () => window.removeEventListener("damai:shortcut", shortcut);
}
