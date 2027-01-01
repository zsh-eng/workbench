import { xxh64 } from "./sync/xxh64";
import { isCover } from "./text";

export const coverCache = "arctic-covers-v1";
const week = 7 * 24 * 60 * 60 * 1000;

// Only the worker sees the publisher URL. Fragments don't reach our host,
// even if an older worker is still in control.
export function coverSource(src: string) {
  if (
    !import.meta.env.PROD ||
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
    "#" +
    encodeURIComponent(url.href)
  );
}

function confirmCover(image: HTMLImageElement) {
  navigator.serviceWorker.controller?.postMessage({
    type: "cover-loaded",
    url: image.src,
  });
}

// Warm a first visit that beat activation. A stale hit stays visible while
// we validate its replacement, even when the publisher is unreachable.
export async function keepCover(image: HTMLImageElement, src: string) {
  if (!import.meta.env.PROD || !navigator.serviceWorker) return;
  const controlled = image.src.startsWith(location.origin + "/.arctic-cover?");
  if (controlled) confirmCover(image);
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, {
        once: true,
      }),
    );
  }
  const source = coverSource(src);
  if (source === src || !image.isConnected) return;
  const cache = await caches.open(coverCache);
  const [stored] = await cache.keys(
    "/.cover/" + encodeURIComponent(new URL(src).href),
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
  if (isCover(fresh)) confirmCover(fresh);
}
