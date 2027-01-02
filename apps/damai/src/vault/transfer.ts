import { plugin } from "../plugins";
import type { VaultBackend } from "./backend";
import {
  dependencyFolder,
  directory,
  isNotePath,
  newAsset,
  newNote,
  pathKey,
  reservedPath,
  sha,
  validPath,
} from "./records";
import { PathConflict, PathIndex } from "./paths";
import type { Entry } from "./types";

interface Native {
  platform: "ios" | "macos" | "android";
  hubOrigin?: string;
  journalOrigin?: string;
  openWeb?(url: string): Promise<boolean>;
  haptic?(kind: "prepare" | "tick" | "snap" | "success"): Promise<void>;
  setBindings?(bindings: { id: string; title: string; chord: string }[]): Promise<void>;
  pickFolderBatches?(signal?: AbortSignal): AsyncIterable<File[]>;
  pickFileBatches?(signal?: AbortSignal): AsyncIterable<File[]>;
  saveJournalBackup?(
    blob: Blob,
    filename: string,
    signal?: AbortSignal,
    publishing?: () => void,
  ): Promise<boolean>;
  pickJournalBackup?(signal?: AbortSignal): Promise<File | undefined>;
  pickFolder?(): Promise<File[]>;
  pickFiles?(): Promise<File[]>;
  saveBlob(blob: Blob, filename: string, signal?: AbortSignal): Promise<boolean>;
}
declare global {
  interface Window {
    damaiNative?: Native;
  }
}
const formats: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  heic: "image/heic",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  markdown: "text/markdown",
};
export function mime(path: string) {
  const ext = path.split(".").at(-1)!.toLowerCase();
  return Object.hasOwn(formats, ext) ? formats[ext] : "application/octet-stream";
}

export type Outcome = {
  imported: number;
  same: number;
  skipped: number;
  conflicts: number;
  failed: number;
  bytes: number;
  first?: string;
  issues: { path: string; reason: string }[];
};
const bytesPerBatch = 8 * 1024 * 1024;
const maxAsset = 128 * 1024 * 1024;
const maxText = 8 * 1024 * 1024;

export async function* batches(files: FileList | File[]) {
  let part: File[] = [],
    size = 0;
  for (const f of files) {
    if (part.length >= 96 || size + f.size > bytesPerBatch) {
      if (part.length) yield part;
      size = 0;
      part = [];
    }
    part.push(f);
    size += f.size;
  }
  if (part.length) yield part;
}
function cleanPath(file: File, parent: string) {
  const raw = file.webkitRelativePath || file.name;
  if (!raw || /^(?:[\\/]|[A-Za-z]:)|(?:^|\/)\.\.?(?:\/|$)|\\/.test(raw))
    throw Error("Unsafe relative path");
  const parts = raw.split("/");
  if (parts.some((p, i) => p.startsWith(".") || (i < parts.length - 1 && dependencyFolder(p))))
    return;
  if (parts.length > 1) parts.shift();
  return validPath((parent ? parent + "/" : "") + parts.join("/"));
}
export function decodeNote(path: string, bytes: ArrayBuffer, actor: string, now: number) {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw Error("Invalid UTF-8");
  }
  if (text.includes("\0")) throw Error("Binary content in a text file");
  const bom = text.startsWith("\ufeff");
  if (bom) text = text.slice(1);
  const note = newNote(path, text, actor, now);
  note.path = validPath(path);
  const first = /\r\n?|\n/.exec(text)?.[0] ?? "\n";
  const eol = first === "\r\n" ? "crlf" : first === "\r" ? "cr" : "lf";
  const mixed =
    /[\r\n]/.test(text.split(first).join("")) || (first === "\r" && text.includes("\r\n"));
  if (bom || eol !== "lf" || mixed) {
    const endings = mixed
      ? Array.from(text.matchAll(/\r\n?|\n/g), ([s]) =>
          s === "\r\n" ? "1" : s === "\r" ? "2" : "0",
        ).join("")
      : undefined;
    note.encoding = { bom, eol, ...(endings ? { endings } : {}) };
  }
  return note;
}
export function encodeNote(note: Entry) {
  const { bom, eol, endings } = note.encoding ?? {};
  const newline = eol === "crlf" ? "\r\n" : eol === "cr" ? "\r" : "\n";
  let i = 0;
  const body =
    !note.snapshot && endings
      ? note.text.replace(/\n/g, () => ["\n", "\r\n", "\r"][Number(endings[i++])] ?? newline)
      : eol === "lf" || !eol
        ? note.text
        : note.text.replaceAll("\n", newline);
  return new TextEncoder().encode((bom ? "\ufeff" : "") + body);
}
export async function importInto(
  vault: VaultBackend,
  source: AsyncIterable<File[]>,
  {
    parent = "",
    onProgress,
    signal,
  }: { parent?: string; onProgress?: (result: Outcome) => void; signal?: AbortSignal } = {},
) {
  const result: Outcome = {
    imported: 0,
    same: 0,
    skipped: 0,
    conflicts: 0,
    failed: 0,
    bytes: 0,
    issues: [],
  };
  const problem = (path: string, reason: string) => {
    if (result.issues.length < 200) result.issues.push({ path, reason });
  };
  const conflict = (entry: Entry, prior?: Entry) => {
    if (
      prior?.path === entry.path &&
      prior.text === entry.text &&
      prior.asset?.digest === entry.asset?.digest &&
      JSON.stringify(prior.encoding) === JSON.stringify(entry.encoding)
    )
      result.same++;
    else {
      result.conflicts++;
      problem(
        entry.path,
        prior ? "A different version already exists" : "A file and folder would share a path",
      );
    }
  };
  // Native pickers stream batches. Decide whether to open a single file
  // only after the picker has finished, including duplicate selections.
  let count = 0;
  let single: string | undefined;
  for await (const group of source)
    for await (const part of batches(group)) {
      signal?.throwIfAborted();
      count += part.length;
      let pending: { entry: Entry; size: number; blob?: Blob }[] = [];
      const paths = new PathIndex();
      // Read a bounded group in parallel. Never retain File handles as our
      // stored bytes. The user may move or remove the picked folder tomorrow.
      for (let i = 0; i < part.length; i += 8) {
        const completed = await Promise.all(
          part.slice(i, i + 8).map(async (file) => {
            let path = file.name;
            try {
              const candidate = cleanPath(file, parent);
              if (!candidate) {
                result.skipped++;
                return;
              }
              path = candidate;
              if (count === 1 && !file.webkitRelativePath) single = path;
              const text = isNotePath(path);
              if (file.size > (text ? maxText : maxAsset))
                throw Error(text ? "Note exceeds 8 MiB" : "Attachment exceeds 128 MiB");
              const now = Number.isFinite(file.lastModified) ? file.lastModified : Date.now();
              const data = await file.arrayBuffer();
              if (data.byteLength !== file.size) throw Error("Incomplete file");
              if (text) return { entry: decodeNote(path, data, vault.actor, now), size: file.size };
              const digest = await sha(data),
                type = mime(path);
              return {
                entry: newAsset(path, { type, digest, size: file.size }, vault.actor, now),
                blob: new Blob([data], { type }),
                size: file.size,
              };
            } catch (e) {
              result.failed++;
              problem(path, e instanceof Error ? e.message : "Could not read file");
            }
          }),
        );
        for (const next of completed) {
          if (!next) continue;
          const { entry } = next;
          if (paths.conflicts(entry.path) || vault.conflicts(entry.path)) {
            conflict(entry, paths.get(entry.path) ?? vault.byPath(entry.path));
            continue;
          }
          paths.add(entry);
          pending.push(next);
        }
      }
      while (pending.length) {
        signal?.throwIfAborted();
        const entries = pending.map((item) => item.entry);
        const files = new Map<string, Blob>();
        for (const { entry, blob } of pending) if (blob) files.set(entry.asset!.digest, blob);
        try {
          await vault.commit(entries, { files });
        } catch (error) {
          if (!(error instanceof PathConflict)) throw error;
          // Another tab claimed a path during the read. Retry only the
          // remaining files, without re-reading a possibly changed source.
          pending = pending.filter(({ entry }) => {
            if (!vault.conflicts(entry.path)) return true;
            conflict(entry, vault.byPath(entry.path));
            return false;
          });
          if (pending.length === entries.length) throw error;
          continue;
        }
        result.imported += entries.length;
        for (const item of pending) result.bytes += item.size;
        result.first ??= entries.find((e) => e.kind === "note")?.id;
        break;
      }
      onProgress?.({ ...result });
    }
  signal?.throwIfAborted();
  if (count === 1 && single && (result.imported || result.same))
    result.first ??= vault.byPath(single)?.id;
  return result;
}
export async function fileBlob(vault: VaultBackend, entry: Entry) {
  if (entry.asset) {
    const blob = await vault.object(entry.asset.digest);
    if (!blob || blob.size !== entry.asset.size)
      throw Error("Attachment missing. Try syncing again.");
    return blob.slice(0, blob.size, mime(entry.path));
  }
  return new Blob([encodeNote(entry)], { type: "text/plain;charset=utf-8" });
}
export async function saveAs(blob: Blob, name: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (window.damaiNative) return window.damaiNative.saveBlob(blob, name, signal);
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.download = name;
  a.href = url;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

function restoreIssue(entry: Entry, bytes: number) {
  if (reservedPath(entry.path)) return "inside a skipped dependency folder";
  if (entry.kind === "asset") return bytes > maxAsset ? "attachment over 128 MiB" : undefined;
  if (bytes > maxText) return "note over 8 MiB";
  if (entry.text.includes("\0")) return "contains null characters";
}

// Select exports at the import site so the bundler can discard the other
// compressors and decoders before the plugin host caches the module.
const loadZip = plugin("zip", async () => {
  const { Zip, ZipPassThrough } = await import("fflate");
  return { Zip, ZipPassThrough };
});

/** ZIP32 STORE. Keep blob slices as file data, frame headers and checksums
 * without retaining another giant contiguous JS buffer. */
export async function zipVault(
  vault: VaultBackend,
  progress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  warn?: (message: string) => void,
) {
  const { Zip, ZipPassThrough } = await loadZip();
  const entries = vault.live().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const parts: BlobPart[] = [],
    chunks: Blob[] = [];
  let buffered = 0;
  const paths = new Set<string>();
  const issues: string[] = [];
  let done = 0,
    size = 22;
  if (entries.length >= 65535) throw Error("Too many files for one ZIP archive.");
  for (const entry of entries) {
    const key = pathKey(validPath(entry.path, true));
    if (paths.has(key))
      throw Error("Two files share " + entry.path + ". Rename one before exporting.");
    paths.add(key);
    const bytes = entry.asset?.size ?? encodeNote(entry).byteLength;
    const issue = restoreIssue(entry, bytes);
    if (issue) issues.push(entry.path + " (" + issue + ")");
    size += bytes + 2 * new TextEncoder().encode(entry.path).length + 128;
    if (size >= 0xffffffff) throw Error("This archive exceeds the 4 GiB ZIP limit.");
  }
  for (const path of paths) {
    for (let parent = directory(path); parent; parent = directory(parent))
      if (paths.has(parent))
        throw Error("A file and a folder share " + parent + ". Rename the file to export.");
  }
  if (issues.length)
    warn?.(
      "The ZIP will keep all files intact. Damai can’t import these files as they are.\n\n" +
        issues.slice(0, 5).join("\n") +
        (issues.length > 5 ? "\n… and " + (issues.length - 5) + " more" : "") +
        "\n\nKeep the original ZIP. To restore, move files out of skipped folders, split large notes or remove null characters from a copy. You can also rename a copy to .bin to import up to 128 MiB as an attachment.",
    );
  const archive = new Zip((error, data) => {
    if (error) throw error;
    if (data.length) {
      parts.push(data as Uint8Array<ArrayBuffer>);
      buffered += data.byteLength;
    }
    if (buffered > 8 * 1024 * 1024 || parts.length > 2048) {
      chunks.push(new Blob(parts));
      parts.length = 0;
      buffered = 0;
    }
  });
  try {
    for (const entry of entries) {
      signal?.throwIfAborted();
      const blob = await fileBlob(vault, entry);
      const pass = new ZipPassThrough(entry.path);
      const date = new Date(entry.updatedAt),
        year = date.getFullYear();
      if (year >= 1980 && year <= 2099) pass.mtime = date;
      archive.add(pass);
      for (let start = 0; start < blob.size; start += 1024 * 1024) {
        signal?.throwIfAborted();
        pass.push(new Uint8Array(await blob.slice(start, start + 1024 * 1024).arrayBuffer()));
      }
      pass.push(new Uint8Array(), true);
      done++;
      if (done % 40 === 0 || done === entries.length) progress?.(done, entries.length);
    }
    archive.end();
    return new Blob([...chunks, ...parts], { type: "application/zip" });
  } catch (error) {
    archive.terminate();
    throw error;
  }
}
