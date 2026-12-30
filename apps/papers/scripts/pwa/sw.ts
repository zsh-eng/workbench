/// <reference lib="webworker" />
import { precacheApp, type PrecacheEntry } from "@workbench/background-activity/precache";
import { precacheKey } from "@workbench/background-activity/service-worker";
import { cacheNames } from "workbox-core";
import { indexedAssets } from "./indexed";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: PrecacheEntry[] };

const entries: PrecacheEntry[] = self.__WB_MANIFEST;
const base = self.registration.scope;
const files = new Map(
  entries.map(({ revision, url }) => [
    new URL(url, base).href,
    precacheKey({ url, revision: revision ?? null }, base),
  ]),
);

async function cachedKeys() {
  const cached = await caches.open(cacheNames.precache);
  return new Set((await cached.keys()).map((request) => request.url));
}

const keys = new URL(self.location.href).searchParams.has("indexed")
  ? indexedAssets(files)
  : cachedKeys;
if (keys === cachedKeys) {
  precacheApp(entries, {
    denylist: [/^\/api(?:\/|$)/],
    assets: {
      pattern: /^\/assets\/[\w.-]+-[\w-]{8,}\.(?:js|mjs|css|woff2|wasm)$/,
      cacheName: "papers-assets",
      maxEntries: 60,
    },
  });
}

// An activated worker doesn't establish that every lazy module can be read.
// Check this worker's revision keys, even when a newer worker is waiting.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "PAPERS_CHECK" || !event.ports[0]) return;
  event.waitUntil(
    keys().then(
      (stored) => event.ports[0].postMessage([...files.values()].every((key) => stored.has(key))),
      () => event.ports[0].postMessage(false),
    ),
  );
});
