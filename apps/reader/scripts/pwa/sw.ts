/// <reference lib="webworker" />
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { clientsClaim } from "workbox-core";
import { ExpirationPlugin } from "workbox-expiration";
import {
  cleanupOutdatedCaches,
  PrecacheController,
  PrecacheRoute,
  type PrecacheEntry,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: PrecacheEntry[];
};

const manifest = self.__WB_MANIFEST;
const precache = new PrecacheController();
precache.addToCacheList(manifest);

// Workbox installs a list serially. Split only installation across four
// lists sharing the same cache. Every install registers its own waitUntil,
// so a failed download still prevents activation. Only the full list can
// safely remove obsolete entries, after the app allows the update.
self.addEventListener("install", (event) => {
  const lanes = Array.from({ length: 4 }, () => new PrecacheController());
  manifest.forEach((entry, i) =>
    lanes[i % lanes.length].addToCacheList([entry]),
  );
  for (const lane of lanes) void lane.install(event);
});
self.addEventListener("activate", precache.activate);
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") event.waitUntil(self.skipWaiting());
});
clientsClaim();
cleanupOutdatedCaches();

registerRoute(new PrecacheRoute(precache));
registerRoute(
  new NavigationRoute(precache.createHandlerBoundToURL("index.html"), {
    // Design frames need the frame-ancestors policy from public/_headers.
    denylist: [/^\/api\//, /^\/design\/frame\//],
  }),
);

// Hashed files outside the precache, such as fonts and on-demand pages.
registerRoute(
  ({ sameOrigin, url }) =>
    sameOrigin && /^\/assets\/.+\.(js|css|woff2|wasm)$/.test(url.pathname),
  new CacheFirst({
    cacheName: "reader-assets",
    plugins: [
      new ExpirationPlugin({ maxEntries: 400, purgeOnQuotaError: true }),
      new CacheableResponsePlugin({ statuses: [200] }),
    ],
  }),
);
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
