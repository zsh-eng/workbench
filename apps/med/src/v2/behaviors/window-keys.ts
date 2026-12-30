/** Window shortcuts are distinct from the keys a list, menu or editor owns.
 * Keep the browser's event type out of the model. */
interface Key {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function windowAction(event: Key, mac: boolean, editing: boolean) {
  const { key, code, ctrlKey, metaKey, shiftKey, altKey } = event;
  if (ctrlKey && metaKey) return;
  if (altKey) {
    if (!editing && !shiftKey && !metaKey && !ctrlKey) {
      if (code === "KeyR") return "resume-search";
      if (code === "KeyW") return "close-file";
      if (code === "Digit1") return "review";
      if (code === "Digit2") return "changes";
    }
    // Option+N is a dead key on macOS. Never intercept typing, including AltGr.
    if (code === "KeyN" && !shiftKey && !metaKey && !ctrlKey && !editing) return "new";
    return;
  }
  if (!metaKey && !ctrlKey) {
    if (key === "?" && !editing) return "shortcuts";
    if (key === "Escape" && !shiftKey) return "escape";
    return;
  }
  if (ctrlKey && !shiftKey && key === "Tab") return "threads";
  if (ctrlKey && mac) {
    if (code === "Minus") return shiftKey ? "forward" : "back";
    // Control+B/E/K are native text-editing keys on macOS.
    if (editing) return;
  }
  if (key.toLowerCase() === "b") return shiftKey ? "panel" : "sidebar";
  if (shiftKey) {
    if (key.toLowerCase() === "o") return "symbols";
    if (key.toLowerCase() === "k") return "files";
    if (key.toLowerCase() === "f") return "content";
    return;
  }
  switch (key.toLowerCase()) {
    case "o":
      return "files";
    case "n":
      return "new";
    case "k":
      return "commands";
    case "e":
      return "expand";
    case "[":
      return "back";
    case "]":
      return "forward";
  }
}
