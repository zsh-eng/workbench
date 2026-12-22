/// <reference lib="webworker" />
import { PrecacheController, type PrecacheEntry } from "workbox-precaching";

// Workbox installs each list serially. Give each free slot the next file,
// so a large file cannot block the files behind it in a fixed partition.
// A controller owns its list, but all use the same default precache.
export async function install(
  event: ExtendableEvent,
  entries: readonly PrecacheEntry[],
  concurrency: number,
) {
  const queue = entries.values();
  let failed = false;
  async function run() {
    for (const entry of queue) {
      if (failed) return;
      const part = new PrecacheController();
      part.addToCacheList([entry]);
      try {
        await part.install(event);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(entries.length, concurrency) }, run),
  );
}
