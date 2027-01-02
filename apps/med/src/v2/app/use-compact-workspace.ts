import { useSyncExternalStore } from "react";

// Below this width the list, a readable column and work panel cannot coexist.
const compact = matchMedia("(max-width: 899px)");
function subscribe(update: () => void) {
  compact.addEventListener("change", update);
  return () => compact.removeEventListener("change", update);
}

export function useCompactWorkspace() {
  return useSyncExternalStore(subscribe, () => compact.matches);
}
