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
import { install } from "./install";

declare const self: ServiceWorkerGlobalScope;

export type { PrecacheEntry };

// A bound on outstanding Workbox jobs, not a target number of connections.
// See bench/ for measured update times on Chromium and WebKit.
const PRECACHE_CONCURRENCY = 16;

interface AppShell {
  denylist: RegExp[];
  assets: { pattern: RegExp; cacheName: string; maxEntries: number };
}

/** The page decides when a complete, waiting update can replace this one. */
export function precacheApp(
  entries: PrecacheEntry[],
  { denylist, assets }: AppShell,
) {
  const precache = new PrecacheController();
  precache.addToCacheList(entries);
  self.addEventListener("install", (event) => {
    event.waitUntil(install(event, entries, PRECACHE_CONCURRENCY));
  });
  // Only the full list can safely remove obsolete entries on activation.
  self.addEventListener("activate", precache.activate);
  self.addEventListener("message", (event) => {
    if (event.data?.type === "SKIP_WAITING")
      event.waitUntil(self.skipWaiting());
  });
  clientsClaim();
  cleanupOutdatedCaches();
  registerRoute(new PrecacheRoute(precache));
  registerRoute(
    new NavigationRoute(precache.createHandlerBoundToURL("index.html"), {
      denylist,
    }),
  );

  // Hashed assets outside the precache are immutable after the first use.
  registerRoute(
    ({ sameOrigin, url }) => sameOrigin && assets.pattern.test(url.pathname),
    new CacheFirst({
      cacheName: assets.cacheName,
      plugins: [
        new ExpirationPlugin({
          maxEntries: assets.maxEntries,
          purgeOnQuotaError: true,
        }),
        new CacheableResponsePlugin({ statuses: [200] }),
      ],
    }),
  );
}
