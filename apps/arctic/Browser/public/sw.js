// Opens Arctic from what is stored (../../OPENING.md): the app shell from this
// cache, the library and saved text from IndexedDB. Nothing here waits on the
// network once the shell is kept. Hashed assets never change. The page opens
// from the cache, and a refresh behind it keeps the newest page for next time.
//
// The cache keeps the files of two versions: the one the last page loaded,
// and the one before, which a tab opened earlier may still be running. A new
// version's page caches its files, then becomes the page that opens, and the
// files of older versions leave.
const CACHE = "arctic-shell-v2";
/** The last page's assets, all its files, and the scanner that found them. */
const VERSION = "/__version.json";
const SCAN_VERSION = 3;
/** How long a refresh may run behind an open page. */
const REFRESH_MS = 30_000;

async function addMissing(cache, paths) {
  const missing = [];
  for (const path of paths)
    if (!(await cache.match(path, { ignoreVary: true, ignoreSearch: true })))
      missing.push(path);
  await cache.addAll(missing);
}

/**
 * Keeps a page for offline use with the hashed scripts and styles it names,
 * and the code that loads later (the sheets, Defuddle), which only the app's
 * scripts name. A kept version must run whole: the page opens from here after
 * a release has taken these files from the host.
 */
async function keepPage(page) {
  const cache = await caches.open(CACHE);
  const html = await page.clone().text();
  const assets = [...new Set(html.match(/\/assets\/[\w.-]+/g) ?? [])].sort();
  const kept = await cache
    .match(VERSION)
    .then((saved) => saved?.json())
    .catch(() => undefined);
  const samePage = kept?.page?.join() === assets.join();
  if (samePage && kept.scan === SCAN_VERSION) {
    await cache.put("/", page);
    return;
  }
  // Vite lists preload dependencies as assets/foo.js. A lazy chunk
  // may itself own a worker (e.g. the shelf's search.worker-HASH.js).
  // Walk each new batch once, including nested imports without preloads.
  const filesToKeep = new Set(assets);
  let batch = assets;
  while (batch.length) {
    await addMissing(cache, batch);
    const scripts = await Promise.all(
      batch
        .filter((asset) => asset.endsWith(".js"))
        .map(async (asset) => (await cache.match(asset))?.text() ?? ""),
    );
    batch = [];
    for (const script of scripts) {
      const chunks =
        /(?:assets\/|import\(\s*["'`]\.\/)([\w.-]+\.(?:js|css))\b/g;
      for (const match of script.matchAll(chunks)) {
        const path = `/assets/${match[1]}`;
        if (filesToKeep.has(path)) continue;
        filesToKeep.add(path);
        batch.push(path);
      }
    }
  }
  const files = [...filesToKeep];
  await cache.put("/", page);
  // An older worker may already have refreshed this page. Repair its file
  // list without evicting the previous release until the next page change.
  if (!samePage) {
    const keep = new Set([...files, ...(kept?.files ?? [])]);
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (path.startsWith("/assets/") && !keep.has(path))
        await cache.delete(request);
    }
  }
  await cache.put(
    VERSION,
    new Response(JSON.stringify({ page: assets, files, scan: SCAN_VERSION }), {
      headers: { "Content-Type": "application/json" },
    }),
  );
}

/** Keeps the newest page and its files for the next open. */
async function refreshPage() {
  const response = await fetch("/", {
    cache: "no-cache",
    signal: AbortSignal.timeout(REFRESH_MS),
  });
  if (response.ok) await keepPage(response);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const page = await fetch("/", { cache: "no-cache" });
      // An error page must not become the page that every open shows.
      if (!page.ok) throw new Error(`The app answered ${page.status}.`);
      await keepPage(page);
      const cache = await caches.open(CACHE);
      await cache.addAll(["/appearance.js", "/icon-64.png", "/favicon.png"]);
    })(),
  );
  self.skipWaiting();
});

// Older caches go, with every version that they kept.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE && key !== COVERS)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// Device-only publisher images, separate from the shell. Cross-origin
// responses are opaque. Cache only after the page has decoded the image,
// including on refresh, so a 404 cannot replace the last good picture.
const COVERS = "arctic-covers-v1";
const pending = new Map();
const smallPreview = 640 * 480;
const limits = { resume: 9, preview: 36, magazine: 64 };
let archived = new Set();
let writes = Promise.resolve();

// Serialize inserts and eviction: simultaneous loads must not evict each
// other's replacement, or restore a response removed by an archive action.
function changeImages(fn) {
  writes = writes.then(fn).catch(() => {});
  return writes;
}

async function trim(cache) {
  const seen = new Set();
  const counts = { resume: 0, preview: 0, magazine: 0 };
  for (const request of (await cache.keys()).reverse()) {
    const { pathname, searchParams } = new URL(request.url);
    const kind = searchParams.get("kind") || "resume";
    const pixels = Number(searchParams.get("pixels")) || Infinity;
    if (
      seen.has(pathname) ||
      (archived.has(pathname) && pixels > smallPreview) ||
      (kind in limits && counts[kind] >= limits[kind])
    ) {
      await cache.delete(request);
    } else {
      seen.add(pathname);
      if (kind in limits) counts[kind]++;
    }
  }
}

self.addEventListener("message", (event) => {
  if (event.data?.type === "cover-loaded")
    pending.get(event.source.id + event.data.url)?.(event.data);
  if (event.data?.type === "archive-covers") {
    archived = new Set(
      event.data.urls.map((src) => "/.cover/" + encodeURIComponent(src)),
    );
    if (archived.size)
      event.waitUntil(
        changeImages(async () => {
          if (await caches.has(COVERS)) await trim(await caches.open(COVERS));
        }),
      );
  }
});

const coverMatch = { ignoreVary: true, ignoreSearch: true };

async function storedKey(cache, path) {
  const [key] = await cache.keys(path, coverMatch);
  return key && new URL(key.url);
}

// An Inbox preview can become a Continue reading card without a fetch.
// Protect it from thumbnail churn while preserving the refresh timestamp.
async function promote(cache, path) {
  const key = await storedKey(cache, path);
  if (key?.searchParams.get("kind") !== "preview") return;
  const hit = await cache.match(key, { ignoreVary: true });
  if (!hit) return;
  key.searchParams.set("kind", "resume");
  await cache.put(key, hit);
  await trim(cache);
}

async function serveCover(event, url) {
  const refresh = url.pathname === "/.arctic-refresh";
  const remote = new URL(decodeURIComponent(url.hash.slice(1)));
  if (!/^https?:$/.test(remote.protocol) || remote.origin === location.origin)
    return Response.error();
  const kind = url.searchParams.get("kind") || "resume";
  const preview = kind !== "magazine" && kind !== "icon";
  const path =
    (preview ? "/.cover/" : "/." + kind + "/") +
    encodeURIComponent(remote.href);
  const cache = await caches.open(COVERS).catch(() => undefined);
  if (cache && !refresh) {
    const hit = await cache.match(path, coverMatch).catch(() => undefined);
    if (hit) {
      if (kind === "resume")
        event.waitUntil(changeImages(() => promote(cache, path)));
      return hit;
    }
  }
  const response = await fetch(remote, {
    mode: "no-cors",
    credentials: "omit",
    cache: refresh ? "no-cache" : "default",
    signal: AbortSignal.timeout(15000),
    referrerPolicy: "no-referrer",
  });
  if (cache && response.type === "opaque") {
    const copy = response.clone();
    const id = event.clientId + url.href;
    const valid = new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(false), 15000);
      pending.set(id, (decoded) => {
        clearTimeout(timeout);
        resolve(decoded);
      });
    });
    event.waitUntil(
      valid
        .then(async (accepted) => {
          pending.delete(id);
          if (!accepted) return;
          const pixels = accepted.pixels || Infinity;
          return changeImages(async () => {
            if (
              preview &&
              pixels > smallPreview &&
              (accepted.archived || archived.has(path))
            )
              return;
            // WebKit can retain old request headers on overwrite. Commit a
            // new version before dropping the last known good response.
            const previous =
              kind === "preview" && (await storedKey(cache, path));
            const params = new URLSearchParams({
              saved: String(Date.now()),
              kind:
                previous && previous.searchParams.get("kind") !== "preview"
                  ? "resume"
                  : kind,
              pixels: String(pixels),
            });
            await cache.put(path + "?" + params, copy);
            await trim(cache);
          });
        })
        .catch(() => {}),
    );
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET") return;
  if (url.origin !== location.origin) return;
  if (
    request.destination === "image" &&
    request.mode === "no-cors" &&
    (url.pathname === "/.arctic-cover" || url.pathname === "/.arctic-refresh")
  ) {
    event.respondWith(serveCover(event, url));
    return;
  }
  if (request.mode === "navigate") {
    // Every page of the app is one document; a path with a file name is not.
    if (/\.\w+$/.test(url.pathname)) return;
    event.respondWith(
      caches.match("/").then((kept) => {
        if (kept) {
          event.waitUntil(refreshPage().catch(() => {}));
          return kept;
        }
        return fetch(request).then((response) => {
          if (response.ok)
            event.waitUntil(keepPage(response.clone()).catch(() => {}));
          return response;
        });
      }),
    );
    return;
  }
  // The theme script runs before every paint: the cached copy at once, the
  // network's for next time.
  if (url.pathname === "/appearance.js") {
    const fresh = fetch(request).then(async (response) => {
      if (response.ok)
        await (await caches.open(CACHE)).put(request, response.clone());
      return response;
    });
    event.waitUntil(fresh.catch(() => {}));
    event.respondWith(
      caches
        .match(request, { ignoreVary: true })
        .then((cached) => cached ?? fresh),
    );
    return;
  }
  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icon-") ||
    url.pathname === "/favicon.png"
  ) {
    // Hashed files never change. A module script asks with an Origin header
    // that the installed copy lacks, so a Vary header must not hide it. A
    // sheet that failed to load asks again with a query (surface.tsx), which
    // the installed copy answers too.
    event.respondWith(
      caches.match(request, { ignoreVary: true, ignoreSearch: true }).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            const copy = response.clone();
            if (response.ok)
              event.waitUntil(
                caches
                  .open(CACHE)
                  .then((cache) => cache.put(url.pathname, copy)),
              );
            return response;
          }),
      ),
    );
  }
});
