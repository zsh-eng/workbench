const coverUrls = new WeakMap<Blob, string>();

/**
 * One object URL per cover Blob, kept while the page lives. The arrival's
 * drawing and the notice share it, and the notice loads without the
 * drawing's chunk.
 */
export function useCoverUrl(cover: Blob | null): string | null {
  if (!cover) return null;
  let url = coverUrls.get(cover);
  if (!url) {
    url = URL.createObjectURL(cover);
    coverUrls.set(cover, url);
  }
  return url;
}
