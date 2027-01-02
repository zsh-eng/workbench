import { xxh64 } from "./sync/xxh64";
import type { Article } from "./articles";

export type ImageKind = "resume" | "preview" | "magazine" | "icon";
let archived = new Set<string>();

// A shared OG URL stays while any Inbox item still needs it. Use library
// state so changes from another device follow the same rule as a local swipe.
export function reconcileImages(articles: Article[]) {
  const active = new Set<string>();
  const removed = new Set<string>();
  for (const a of articles) {
    if (!a.image || !URL.canParse(a.image)) continue;
    (a.saved && !a.archived ? active : removed).add(new URL(a.image).href);
  }
  for (const url of active) removed.delete(url);
  archived = removed;
  navigator.serviceWorker.controller?.postMessage({
    type: "archive-covers",
    urls: [...removed],
  });
}

export const coverCache = "arctic-covers-v1";
const week = 7 * 24 * 60 * 60 * 1000;

// Only the worker sees the publisher URL. Fragments don't reach our host,
// even if an older worker is still in control.
// Standalone Bun studies render shelf artwork without Vite or a service worker.
const useWorker = import.meta.env?.PROD;
export function coverSource(src: string, kind: ImageKind) {
  if (
    !useWorker ||
    !URL.canParse(src) ||
    !navigator.serviceWorker?.controller
  )
    return src;
  const url = new URL(src);
  if (url.origin === location.origin || !/^https?:$/.test(url.protocol))
    return src;
  // Browsers can coalesce image requests that differ only by fragment.
  const key = xxh64(new TextEncoder().encode(url.href));
  return (
    "/.arctic-cover?" +
    performance.timeOrigin +
    "&" +
    key +
    "&kind=" +
    kind +
    "#" +
    encodeURIComponent(url.href)
  );
}

function confirmCover(image: HTMLImageElement, src: string) {
  navigator.serviceWorker.controller?.postMessage({
    type: "cover-loaded",
    url: image.src,
    pixels: image.naturalWidth * image.naturalHeight,
    archived: archived.has(new URL(src).href),
  });
}

// Warm a first visit that beat activation. A stale hit stays visible while
// we validate its replacement, even when the publisher is unreachable.
export async function keepCover(
  image: HTMLImageElement,
  src: string,
  kind: ImageKind,
) {
  if (!useWorker || !navigator.serviceWorker) return;
  const controlled = image.src.startsWith(location.origin + "/.arctic-cover?");
  if (controlled) confirmCover(image, src);
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, {
        once: true,
      }),
    );
  }
  const source = coverSource(src, kind);
  if (source === src || !image.isConnected) return;
  const cache = await caches.open(coverCache);
  const [stored] = await cache.keys(
    (kind === "icon" || kind === "magazine" ? "/." + kind + "/" : "/.cover/") +
      encodeURIComponent(new URL(src).href),
    { ignoreVary: true, ignoreSearch: true },
  );
  if (!stored && controlled) return; // The worker is saving this load.
  if (
    stored &&
    Date.now() - Number(new URL(stored.url).searchParams.get("saved")) < week
  )
    return;
  const fresh = new Image();
  fresh.referrerPolicy = "no-referrer";
  fresh.fetchPriority = "low";
  // A previous refresh may still be in WebKit's decoded image cache.
  fresh.src = source.replace(
    "/.arctic-cover?",
    "/.arctic-refresh?" + Date.now() + "&",
  );
  await fresh.decode();
  if (kind === "icon" || kind === "magazine" || fresh.naturalWidth >= 300)
    confirmCover(fresh, src);
}
