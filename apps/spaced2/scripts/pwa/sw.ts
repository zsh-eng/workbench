import { precacheApp, type PrecacheEntry } from "@workbench/background-activity/precache";

import { runtimeAssets } from "./assets";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: PrecacheEntry[];
};

precacheApp(self.__WB_MANIFEST, {
  denylist: [/^\/api(?:\/|$)/],
  // KaTeX fonts and the Elements page are fetched on demand.
  assets: {
    pattern: runtimeAssets,
    cacheName: "spaced-assets",
    maxEntries: 60,
  },
});
