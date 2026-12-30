// When iOS owns the Journal, never fall back to opening an unrelated
// browser database. This also works while the vault is unavailable.
export function opensNativeJournal() {
  return (
    window.damaiNative?.platform === "ios" || document.documentElement.dataset.platform === "ios"
  );
}

export async function openNativeJournal() {
  const bridge = (
    window as Window & {
      webkit?: {
        messageHandlers?: {
          damaiJournal?: { postMessage(message: { open: boolean }): Promise<unknown> };
        };
      };
    }
  ).webkit?.messageHandlers?.damaiJournal;
  if (!bridge) throw Error("Can’t reach Journal on this device. Reopen Damai and try again.");
  await bridge.postMessage({ open: true });
}
