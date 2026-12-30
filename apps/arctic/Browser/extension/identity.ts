// No credentials pass through this event. Only a tab at the exact shelf
// origin can revoke the extension connection, never create one.
declare const ARCTIC_WEB: string;
const world = globalThis as typeof globalThis & { arcticSignOut?: boolean };
if (location.origin === ARCTIC_WEB && window.top === window && !world.arcticSignOut) {
  world.arcticSignOut = true;
  const notify = (op: "logout" | "verify") =>
    void chrome.runtime.sendMessage({ target: "worker", request: { op } }).catch(() => {});
  window.addEventListener("arctic:sign-out", () => notify("logout"));
  window.addEventListener("arctic:account-changed", () => notify("verify"));
}
export {};
