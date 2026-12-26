import { createElement } from "react";

// React.lazy suspends on first render even if Profile already fetched the
// module. Keep the resolved component so a warm tap can render synchronously.
type StatsModule = typeof import("./StatsRoute");
let loaded: StatsModule | undefined;

export async function loadStatsPage() {
  loaded ??= await import("./StatsRoute");
  return loaded;
}

export function cachedStatsPage() {
  return loaded && createElement(loaded.default);
}
