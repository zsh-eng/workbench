import { precacheApp, type PrecacheEntry } from "@workbench/background-activity/precache";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import { registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";

import { runtimeAssets, deviceArt, illustrations } from "./assets";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: PrecacheEntry[];
};

precacheApp(self.__WB_MANIFEST, {
  // Design frames need the frame-ancestors policy from public/_headers.
  denylist: [/^\/api\//, /^\/design\/frame\//],
  assets: {
    pattern: runtimeAssets,
    cacheName: "reader-assets",
    maxEntries: 400,
  },
});

// Keep the device strips and stills on demand, with their own eviction
// budget so browsing previews cannot displace code or fonts.
for (const [pattern, cacheName, maxEntries] of [
  [deviceArt, "reader-device-art", 100],
  [illustrations, "reader-illustrations", 24],
] as const) {
  registerRoute(
    ({ sameOrigin, url }) => sameOrigin && pattern.test(url.pathname),
    new CacheFirst({
      cacheName,
      plugins: [
        new ExpirationPlugin({ maxEntries, purgeOnQuotaError: true }),
        new CacheableResponsePlugin({ statuses: [200] }),
      ],
    }),
  );
}

for (const [origin, name, maxEntries] of [
  ["https://fonts.googleapis.com", "stylesheets", 10],
  ["https://fonts.gstatic.com", "webfonts", 30],
] as const) {
  registerRoute(
    ({ url }) => url.origin === origin,
    new CacheFirst({
      cacheName: "google-fonts-" + name,
      plugins: [
        new ExpirationPlugin({ maxEntries, maxAgeSeconds: 365 * 86400 }),
        new CacheableResponsePlugin({ statuses: [0, 200] }),
      ],
    }),
  );
}
