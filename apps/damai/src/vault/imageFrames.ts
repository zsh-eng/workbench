import type { Entry } from "./types";
import { resolveFile } from "../search/graph";
import { basename, destination } from "../search/links";
import { pathKey } from "./records";

export type Frame = { width: number; height: number };
const supported = /\.(?:png|avif|heic|jpe?g|gif|bmp|tiff?|webp|svg)$/i;
function frame(width: number, height: number): Frame | undefined {
  if (width > 0 && height > 0 && width < 1e6 && height < 1e6) return { width, height };
}

// The source image remains authoritative. Only use the bounded header for
// layout, never to select a decoder, a MIME type or a file to open.
export function imageFrame(bytes: ArrayBuffer): Frame | undefined {
  if (bytes.byteLength < 12) return;
  const d = new DataView(bytes);
  const magic = d.getUint32(0);
  if (magic === 0x89504e47 && d.byteLength >= 24 && d.getUint32(12) === 0x49484452)
    return frame(d.getUint32(16), d.getUint32(20));
  if (magic === 0x47494638) return frame(d.getUint16(6, true), d.getUint16(8, true));
  if (magic === 0x52494646 && d.byteLength >= 30 && d.getUint32(8) === 0x57454250) {
    const kind = d.getUint32(12);
    if (kind === 0x56503858)
      return frame(1 + (d.getUint32(23, true) >>> 8), 1 + (d.getUint32(26, true) >>> 8));
    if (kind === 0x56503820)
      return frame(d.getUint16(26, true) & 0x3fff, d.getUint16(28, true) & 0x3fff);
    if (kind === 0x5650384c) {
      const bits = d.getUint32(21, true);
      return frame(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
    }
  }
  if (d.getUint16(0) === 0xffd8) {
    let turned = false;
    for (let i = 2; i + 9 < d.byteLength && d.getUint8(i) === 255;) {
      const marker = d.getUint8(i + 1);
      if (marker === 255) {
        i++;
        continue;
      }
      if (marker === 0xda || marker === 0xd9) return;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        const w = d.getUint16(i + 7),
          h = d.getUint16(i + 5);
        return turned ? frame(h, w) : frame(w, h);
      }
      const size = d.getUint16(i + 2);
      if (size < 2) return;
      const end = Math.min(d.byteLength, i + size + 2);
      if (marker === 0xe1 && i + 18 <= end && d.getUint32(i + 4) === 0x45786966) {
        const base = i + 10,
          le = d.getUint16(base) === 0x4949;
        const first = base + d.getUint32(base + 4, le);
        if (first + 2 <= end) {
          const count = d.getUint16(first, le);
          for (let j = 0, p = first + 2; j < count && p + 12 <= end; j++, p += 12)
            if (d.getUint16(p, le) === 0x0112) {
              const orientation = d.getUint16(p + 8, le);
              turned = orientation >= 5 && orientation <= 8;
              break;
            }
        }
      }
      i += 2 + size;
    }
    return;
  }
  // Reading text only deliberately avoids parsing arbitrary SVG nodes.
  const head = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 4096)));
  const tag = /<svg\b[^>]*>/i.exec(head)?.[0];
  if (!tag) return;
  const width = /\swidth\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(tag)?.[1];
  const height = /\sheight\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(tag)?.[1];
  if (width && height) return frame(+width, +height);
  const box = /\sviewBox\s*=\s*["']([^"']+)["']/i
    .exec(tag)?.[1]
    ?.trim()
    .split(/[\s,]+/);
  if (box?.length === 4) return frame(Number(box[2]), Number(box[3]));
}

export async function readFrame(path: string, blob: Blob) {
  if (!supported.test(path)) return;
  try {
    return imageFrame(await blob.slice(0, /\.(?:jpe?g)$/i.test(path) ? 98304 : 4096).arrayBuffer());
  } catch {
    // A missing hint must never prevent an import.
    return;
  }
}

// Geometry is derived local metadata. Cached source bytes are keyed by
// immutable digest and never substitute for link resolution.
export class ImageFrames {
  // Keep a few recent, small compressed sources. View widgets still own and
  // revoke their own object URLs, and never retain detached image elements.
  private sources = new Map<string, Blob>();
  remember(digest: string, file: Blob) {
    if (file.size > 2 * 1024 * 1024) return;
    this.sources.delete(digest);
    if (this.sources.size >= 4) this.sources.delete(this.sources.keys().next().value!);
    this.sources.set(digest, file);
  }
  recent(digest: string) {
    return this.sources.get(digest);
  }
  private frames = new Map<string, Frame>();
  private names = new Map<string, Set<string>>();
  private paths = new Map<string, string>();
  track(entry: Entry, size?: Frame) {
    if (!entry.asset) return;
    const old = this.paths.get(entry.id),
      path = pathKey(entry.path);
    if (old && (old !== path || entry.deleted || !supported.test(path))) {
      const group = this.names.get(basename(old));
      group?.delete(entry.id);
      if (!group?.size) this.names.delete(basename(old));
      this.paths.delete(entry.id);
    }
    if (entry.deleted || !supported.test(path)) {
      this.frames.delete(entry.id);
      return;
    }
    this.paths.set(entry.id, path);
    const group = this.names.get(pathKey(basename(path))) ?? new Set<string>();
    group.add(entry.id);
    this.names.set(pathKey(basename(path)), group);
    if (size) this.frames.set(entry.id, size);
  }
  size(id: string) {
    return this.frames.get(id);
  }
  resolve(
    source: Entry,
    target: string,
    syntax: "wiki" | "markdown",
    byPath: (path: string, except?: string) => Entry | undefined,
  ) {
    const path = destination(syntax === "wiki" ? target.split("|", 1)[0]! : target).destination;
    if (!supported.test(path)) return;
    const found = resolveFile(source, path, syntax, (full, named) => {
      if (named) {
        const group = this.names.get(pathKey(full));
        if (!group) return;
        if (group.size === 1) return { targetId: group.values().next().value!, reason: null };
      } else {
        const match = byPath(full);
        if (!match) return;
        if (!byPath(full, match.id) && match.asset && supported.test(match.path))
          return { targetId: match.id, reason: null };
      }
      // Ambiguity, competing notes, and aliases go to the full resolver.
      return { targetId: null, reason: "ambiguous" };
    });
    return found.targetId ?? undefined;
  }
}
