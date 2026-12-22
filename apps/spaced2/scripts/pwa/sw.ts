import {
  precacheApp,
  type PrecacheEntry,
} from "@workbench/background-activity/precache";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: PrecacheEntry[];
};

precacheApp(self.__WB_MANIFEST, {
  denylist: [/^\/api(?:\/|$)/],
  // KaTeX fonts and the Elements page are fetched on demand.
  assets: {
    pattern: /^\/assets\/.+\.(js|css|woff2|woff|ttf)$/,
    cacheName: "spaced-assets",
    maxEntries: 60,
  },
});
