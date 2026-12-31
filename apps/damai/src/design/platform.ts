// Compact windows on Mac use the same web controls as Safari. A wrapped
// app declares its platform independently of its user agent.
export const android =
  typeof window !== "undefined" &&
  (window.damaiNative?.platform === "android" ||
    (!window.damaiNative && /Android/i.test(navigator.userAgent)));

export const mac = typeof navigator !== "undefined" && /Mac|iPad|iPhone/.test(navigator.platform);

// An IME can report the confirming key as Enter after clearing isComposing.
// Key code 229 still belongs to the IME. Leave it alone at both the field
// and the document level, including while a search reply is pending.
// AltGr produces ordinary text. Firefox on Mac also reports AltGraph for
// the Option key itself, which may emit a symbol instead of the key label.
export function composingKey(e: KeyboardEvent) {
  return (
    e.isComposing ||
    e.keyCode === 229 ||
    ["Dead", "Unidentified", "Process", "AltGraph"].includes(e.key) ||
    (!mac && e.altKey && e.getModifierState("AltGraph"))
  );
}

export type PhoneChrome = {
  journal?: boolean;
  visible: boolean;
  editing: boolean;
  keyboard: boolean;
  title: string;
  dark: boolean;
  back: boolean;
  forward: boolean;
  file: string;
  actions: { id: string; title: string }[][];
};

type AppleEnvironment = Window & {
  webkit?: {
    messageHandlers?: {
      damaiChrome?: { postMessage(state: PhoneChrome): Promise<boolean> };
      damaiPalette?: ApplePalette;
      damaiWriting?: { postMessage(request: Record<string, unknown>): Promise<boolean> };
      damaiWriteAtPoint?: { postMessage(request: Record<string, unknown>): Promise<boolean> };
      damaiSidebar?: AppleSidebar;
    };
  };
};

export function appleNavigation() {
  if (window.damaiNative?.platform !== "ios") return;
  return (window as AppleEnvironment).webkit?.messageHandlers?.damaiChrome;
}

export type ApplePalette = { postMessage(message: Record<string, unknown>): Promise<boolean> };
export function applePalette() {
  if (window.damaiNative?.platform !== "ios") return;
  return (window as AppleEnvironment).webkit?.messageHandlers?.damaiPalette;
}

export type AppleSidebar = { postMessage(message: Record<string, unknown>): Promise<boolean> };
export function appleSidebar() {
  if (window.damaiNative?.platform !== "ios") return;
  return (window as AppleEnvironment).webkit?.messageHandlers?.damaiSidebar;
}

// Only the new iPhone host advertises tap-to-write. Older iOS companions,
// iPad and Catalyst retain the optional Focus writing command.
export function appleWriteAtPoint() {
  if (typeof window === "undefined" || window.damaiNative?.platform !== "ios") return;
  return (window as AppleEnvironment).webkit?.messageHandlers?.damaiWriteAtPoint;
}

export function appleWriting() {
  if (typeof window === "undefined" || window.damaiNative?.platform !== "ios") return;
  return (window as AppleEnvironment).webkit?.messageHandlers?.damaiWriting;
}
