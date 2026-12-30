import { useSyncExternalStore } from "react";
import { useViewSetting, viewSettings } from "./view-settings";

// Whether Find file shows the selected file beside the results. Off keeps the
// picker a narrow list. Every picker and window shares the choice
// (view-settings.ts).

export function setFilePreviewShown(on: boolean) {
  viewSettings.filePreview.set(on ? "on" : "off");
}

export function useFilePreviewShown() {
  return useViewSetting(viewSettings.filePreview) === "on";
}

// Hiding the preview should also stop decoding and highlighting its file.
// Keep the preference for the next time the two columns fit.
const narrowQuery = typeof matchMedia === "function" ? matchMedia("(max-width: 700px)") : undefined;
function subscribeWidth(change: () => void) {
  narrowQuery?.addEventListener("change", change);
  return () => narrowQuery?.removeEventListener("change", change);
}
const narrow = () => narrowQuery?.matches ?? false;

export function useNarrowPicker() {
  return useSyncExternalStore(subscribeWidth, narrow);
}
