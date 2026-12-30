// Compact windows on Mac use the same web controls as Safari. A wrapped
// app declares its platform independently of its user agent.
export const android =
  typeof window !== "undefined" &&
  (window.damaiNative?.platform === "android" ||
    (!window.damaiNative && /Android/i.test(navigator.userAgent)));

export type PhoneChrome = {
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
    messageHandlers?: { damaiChrome?: { postMessage(state: PhoneChrome): Promise<boolean> } };
  };
};

export function appleNavigation() {
  if (window.damaiNative?.platform !== "ios") return;
  return (window as AppleEnvironment).webkit?.messageHandlers?.damaiChrome;
}
