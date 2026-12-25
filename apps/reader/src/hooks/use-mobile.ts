import * as React from "react";

const MOBILE_BREAKPOINT = 768;

function subscribe(notify: () => void) {
  const query = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export function useIsMobile() {
  return React.useSyncExternalStore(
    subscribe,
    () => window.innerWidth < MOBILE_BREAKPOINT,
    () => false,
  );
}
