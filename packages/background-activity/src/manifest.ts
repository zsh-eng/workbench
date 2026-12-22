import type { PrecacheEntry } from "./service-worker";

export type Asset = PrecacheEntry & { size: number };

/** Compare Workbox identities. A renamed chunk must be fetched even if
 * the content was already stored under another name. */
export function changedFiles(
  previous: readonly PrecacheEntry[],
  next: readonly Asset[],
) {
  const known = new Map(previous.map(({ url, revision }) => [url, revision]));
  return next.filter(
    ({ url, revision }) => !known.has(url) || known.get(url) !== revision,
  );
}

export function updateSummary(
  previous: readonly PrecacheEntry[],
  next: readonly Asset[],
  source: string,
) {
  const changed = changedFiles(previous, next);
  const bytes = changed.reduce((sum, file) => sum + file.size, 0);
  return `Update from ${source}: ${changed.length} of ${next.length} files (${bytes} bytes uncompressed).`;
}
