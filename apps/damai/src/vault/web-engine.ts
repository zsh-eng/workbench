// Keep the small JS bindings alongside their caller. A failed dynamic
// module import can remain rejected until the next page load. The WASM
// itself stays cold until the first edit or snapshot.
import { LoroDoc, Cursor, VersionVector } from "loro-crdt/web";
import init from "loro-crdt/web/loro_wasm.js";
import binary from "loro-crdt/web/loro_wasm_bg.wasm?url";

// The service worker already knows the content-hashed URL. A regular
// keepalive request survives a first save followed by an immediate reload.
// Starting a CacheStorage read as WebKit tears down the old window can
// raise a context-stopped error, even with a rejection handler.
async function moduleBytes() {
  const cached = () => globalThis.caches?.match(binary).catch(() => undefined);
  // WebKit can block a worker fetch before it reaches the service worker
  // when offline. An open page may also predate its first controller.
  if (!navigator.onLine) {
    const stored = await cached();
    if (stored?.ok) return stored;
  }
  try {
    const response = await fetch(binary, { keepalive: true });
    if (!response.ok) throw Error("Could not load the editing engine");
    return response;
  } catch (error) {
    if (navigator.onLine) {
      const stored = await cached();
      if (stored?.ok) return stored;
    }
    throw error;
  }
}

export async function load() {
  await init({ module_or_path: await moduleBytes() });
  return { LoroDoc, Cursor, VersionVector };
}
