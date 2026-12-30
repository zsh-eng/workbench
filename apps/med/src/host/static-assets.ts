import { readFile, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

const compress = promisify(gzip);
const expand = promisify(gunzip);

/** The public JS and CSS that Vite names by content, never HTML, maps or
 * user data. Skip tiny files and bound the cost of one compression job. */
export function gzipCandidate(path: string, size: number) {
  return (
    size >= 1024 && size <= 2 * 1024 * 1024 && /^\/assets\/[\w.-]+-[\w-]{8}\.(?:js|css)$/.test(path)
  );
}

interface PackedAsset {
  gzip: Uint8Array;
  size: number;
}
export type EmbeddedAssets = (path: string) => Promise<Uint8Array | PackedAsset | undefined>;

// RFC 9110 section 12.5.3. A coding's own weight overrides *. Identity is the
// fallback unless explicitly excluded. Fail closed on a malformed weight.
export function assetEncoding(value: string | undefined, available = true) {
  const weights = new Map<string, number>();
  for (const item of value?.split(",") ?? []) {
    const [key, ...params] = item.toLowerCase().split(";");
    const coding = key!.trim();
    if (coding !== "gzip" && coding !== "identity" && coding !== "*") continue;
    const match = /^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/.exec(params.join(";"));
    const weight = params.length === 0 ? 1 : match ? Number(match[1]) : 0;
    weights.set(coding, Math.min(weight, weights.get(coding) ?? 1));
  }
  const identity = weights.get("identity");
  const star = weights.get("*");
  const quality = weights.get("gzip") ?? star ?? 0;
  if (available && quality > 0 && quality >= (identity ?? 0)) return "gzip";
  if ((identity ?? star) !== 0) return "identity";
  return undefined;
}

// Node serves the ordinary build tree. Share concurrent gzip work and bound
// both pending and cached memory by the original, larger source sizes.
// The packaged host already embeds one encoded copy, so bypass this cache.
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES = 128;
interface Entry {
  size: number;
  busy: boolean;
  work: Promise<Uint8Array>;
}

export function createAssetReader(embedded?: EmbeddedAssets) {
  const cache = new Map<string, Entry>();
  let total = 0;

  function encoded(key: string, size: number, load: () => Promise<Uint8Array>) {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit.work;
    }
    // Never queue unbounded zlib jobs when a burst needs more than the
    // budget. Identity remains available while existing reads finish.
    const fits = () => cache.size < MAX_ENTRIES && total + size <= MAX_SOURCE_BYTES;
    for (const [name, item] of cache) {
      if (fits()) break;
      if (!item.busy) {
        total -= item.size;
        cache.delete(name);
      }
    }
    if (!fits()) return;
    const work = load().then((bytes) => compress(bytes, { level: 4 }));
    const entry = { size, busy: true, work };
    total += size;
    cache.set(key, entry);
    void work.then(
      () => {
        entry.busy = false;
      },
      () => {
        total -= size;
        cache.delete(key);
      },
    );
    return work;
  }

  return async function asset(
    path: string,
    file: string,
    accept: string | undefined,
    head: boolean,
  ) {
    const bundled = await embedded?.(path);
    const raw = bundled instanceof Uint8Array ? bundled : undefined;
    const packed = bundled && !(bundled instanceof Uint8Array) ? bundled : undefined;
    const info = bundled ? undefined : await stat(file);
    if (info && (!info.isFile() || info.size > 32 * 1024 * 1024)) throw new Error("Not an asset");
    const size = packed?.size ?? raw?.byteLength ?? info!.size;
    const load = () => (raw ? Promise.resolve(raw) : readFile(file));

    const vary = gzipCandidate(path, size);
    const preferred = assetEncoding(accept, vary);
    if (!preferred) return;
    if (preferred === "gzip") {
      const key = info
        ? `${path}:${info.dev}:${info.ino}:${info.mtimeMs}:${info.ctimeMs}:${size}`
        : path;
      const data = packed?.gzip ?? (await encoded(key, size, load));
      if (data) return { vary, gzip: true, length: data.byteLength, data: head ? undefined : data };
      if (!assetEncoding(accept, false)) return;
    }
    const data = head ? undefined : packed ? await expand(packed.gzip) : await load();
    return { vary, gzip: false, length: data?.byteLength ?? size, data };
  };
}
