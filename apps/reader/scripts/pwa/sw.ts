import { precacheApp, type PrecacheEntry } from "@workbench/background-activity/precache";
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

// Keep the device strips and stills on demand, with their own eviction
// budget so browsing previews cannot displace code or fonts.
registerRoute(
  ({ sameOrigin, url }) =>
    sameOrigin && /^\/assets\/[a-z]+-(?:light|dark)-\d+-[\w-]+\.webp$/.test(url.pathname),
  new CacheFirst({
    cacheName: "reader-device-art",
    plugins: [
      new ExpirationPlugin({ maxEntries: 100, purgeOnQuotaError: true }),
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
