// On a first visit the worker can take control before or after the image
// finishes. Observe the request at mount, then replay successful early loads
// through the worker using the browser's HTTP cache.
export function cacheEarlyImage(image: HTMLImageElement | null) {
  const worker = navigator.serviceWorker;
  if (!image || !worker || worker.controller) return;
  image.addEventListener(
    "load",
    () => {
      const url = image.currentSrc;
      const cache = () => void fetch(url, { cache: "force-cache" }).catch(() => {});
      if (worker.controller) cache();
      else worker.addEventListener("controllerchange", cache, { once: true });
    },
    { once: true },
  );
}
