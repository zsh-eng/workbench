import { getRuntimeStorage } from "@/features/sync-lab/runtime";
import { getDebugEnabled } from "@/lib/debug-preference";

export const selectionPrototypes = {
  extend: [
    "Extend selection",
    "Tap the page break to select the rest of the sentence.",
  ],
  current: ["Small tab", "Tap or pull the small tab to finish the sentence."],
  follow: [
    "Follow the handle",
    "Drag the dotted arrow below the handle. Hold near the bottom to move through words, or tap to finish the sentence.",
  ],
} as const;

export type SelectionPrototype = keyof typeof selectionPrototypes;
const KEY = "reader-debug-page-selection";
let session: SelectionPrototype = "extend";

/** Chosen in Debug tools and read as a book opens. */
export function readSelectionPrototype(): SelectionPrototype {
  if (!getDebugEnabled()) return "extend";
  try {
    const value = getRuntimeStorage().getItem(KEY);
    return value === "follow" || value === "current" ? value : "extend";
  } catch {
    return session;
  }
}

export function setSelectionPrototype(value: SelectionPrototype) {
  session = value;
  try {
    getRuntimeStorage().setItem(KEY, value);
  } catch {
    // The choice still applies until reload.
  }
}
