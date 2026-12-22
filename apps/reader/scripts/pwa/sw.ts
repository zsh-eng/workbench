import {
  precacheApp,
  type PrecacheEntry,
} from "@workbench/background-activity/precache";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import { registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: PrecacheEntry[];
};

precacheApp(self.__WB_MANIFEST, {
  // Design frames need the frame-ancestors policy from public/_headers.
  denylist: [/^\/api\//, /^\/design\/frame\//],
  assets: {
    pattern: /^\/assets\/.+\.(js|css|woff2|wasm)$/,
    cacheName: "reader-assets",
    maxEntries: 400,
  },
});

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
