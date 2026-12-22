/// <reference lib="webworker" />
import { PrecacheController, type PrecacheEntry } from "workbox-precaching";
import { install } from "../src/install";

declare const self: ServiceWorkerGlobalScope & {
  trial: { entries: PrecacheEntry[]; limit: number; mode: "fixed" | "queue" };
};
const { entries, limit, mode } = self.trial;
self.addEventListener("install", (event) => {
  if (mode === "queue") {
    event.waitUntil(install(event, entries, limit));
    return;
  }
  // Original Reader implementation. With one slot this is stock Workbox.
  const lanes = Array.from({ length: limit }, () => new PrecacheController());
  entries.forEach((entry, index) =>
    lanes[index % limit].addToCacheList([entry]),
  );
  for (const lane of lanes) void lane.install(event);
});
