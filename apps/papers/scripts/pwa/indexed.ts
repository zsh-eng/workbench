import { openDB, type DBSchema } from "idb";

declare const self: ServiceWorkerGlobalScope;
interface FileBody {
  bytes: ArrayBuffer;
  headers: [string, string][];
}
interface AssetDB extends DBSchema {
  files: { key: string; value: FileBody };
}

// Some profiles acknowledge Cache.put but immediately return a miss. In those
// profiles only, persist the public build manifest separately from user data.
export function indexedAssets(files: Map<string, string>) {
  const database = openDB<AssetDB>("papers-app-assets", 1, {
    upgrade(db) {
      db.createObjectStore("files");
    },
  });
  const keys = async () => new Set(await (await database).getAllKeys("files"));

  async function install() {
    const present = await keys();
    const staged = new Map<string, FileBody>();
    const queue = files.entries();
    async function download() {
      for (const [url, key] of queue) {
        if (present.has(key)) continue;
        // Cloudflare canonicalizes /index.html to /. Keep the versioned
        // index key while fetching the canonical same-origin document.
        const source =
          url === new URL("index.html", self.registration.scope).href
            ? self.registration.scope
            : url;
        const response = await fetch(source, {
          cache: "reload",
          mode: "same-origin",
          redirect: "error",
        });
        if (
          response.status !== 200 ||
          (!url.endsWith(".html") && response.headers.get("content-type")?.startsWith("text/html"))
        )
          throw Error("App file unavailable: " + url);
        const headers = new Headers(response.headers);
        // arrayBuffer has already decoded the transport encoding.
        for (const name of ["content-encoding", "content-length", "transfer-encoding"])
          headers.delete(name);
        staged.set(key, { bytes: await response.arrayBuffer(), headers: [...headers] });
      }
    }
    await Promise.all(Array.from({ length: 12 }, download));
    // Commit a complete update. The previous worker still needs its own files.
    const tx = (await database).transaction("files", "readwrite");
    await Promise.all([tx.done, ...[...staged].map(([key, body]) => tx.store.put(body, key))]);
    const stored = await keys();
    if (![...files.values()].every((key) => stored.has(key)))
      throw Error("App installation incomplete");
  }

  async function activate() {
    const keep = new Set(files.values());
    const stale = [...(await keys())].filter((key) => !keep.has(key));
    const tx = (await database).transaction("files", "readwrite");
    await Promise.all([tx.done, ...stale.map((key) => tx.store.delete(key))]);
    await self.clients.claim();
  }

  self.addEventListener("install", (event) => event.waitUntil(install()));
  self.addEventListener("activate", (event) => event.waitUntil(activate()));
  self.addEventListener("message", (event) => {
    if (event.data?.type === "SKIP_WAITING") event.waitUntil(self.skipWaiting());
  });
  self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    // WebKit can retain the fragment on a navigation request. Every Papers
    // route lives in the hash and shares the same index document.
    url.hash = "";
    if (url.pathname === "/" && (!url.search || request.mode === "navigate")) {
      url.pathname = "/index.html";
      url.search = "";
    }
    const key = files.get(url.href);
    if (!key) return;
    event.respondWith(
      database
        .then((db) => db.get("files", key))
        .catch(() => undefined)
        .then((file) =>
          file ? new Response(file.bytes, { headers: file.headers }) : fetch(request),
        ),
    );
  });
  return keys;
}
