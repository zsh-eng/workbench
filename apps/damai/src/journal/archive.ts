import { sha } from "../vault/records";
import {
  compareRevisions,
  parseEvent,
  references,
  validateParents,
  type JournalEvent,
  type ObjectRef,
} from "./model";

// Both clients write a small, fixed subset of POSIX tar. There are no
// directories to walk, compressed streams, links or user-supplied paths.
// The manifest and content addresses determine every other byte we accept.
const encoder = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const block = 512;
const padding = (length: number) => (-length >>> 0) & (block - 1);
const total = (length: number) => block + length + padding(length);
const bad = () => Error("This file isn’t a complete Journal backup.");
export const maxMetadata = 64 * 1024 * 1024;
export const maxRecords = 100000;
const extensions = new Map(
  Object.entries({
    "text/markdown": "md",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/heic": "heic",
    "image/heif": "heif",
    "image/gif": "gif",
    "audio/mp4": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
  }),
);

function header(name: string, length: number, savedAt: number) {
  const data = new Uint8Array(block);
  const put = (offset: number, value: string) => data.set(encoder.encode(value), offset);
  const octal = (n: number) => n.toString(8).padStart(11, "0");
  put(0, name);
  put(100, "0000600\0" + "0000000\0" + "0000000");
  put(124, octal(length));
  put(136, octal(Math.floor(savedAt / 1000)));
  put(148, "        0");
  put(257, "ustar\0" + "00");
  const sum = data.reduce((v, n) => v + n, 0);
  put(148, sum.toString(8).padStart(6, "0") + "\0");
  return data;
}

type Asset = { ref: ObjectRef; markdown: boolean; path: string };
export type BackupInfo = {
  savedAt: number;
  entries: number;
  revisions: number;
  files: number;
  digest: string;
};
export type BackupOptions = {
  signal?: AbortSignal;
  progress?: (done: number, files: number) => void;
};
const order = (a: JournalEvent, b: JournalEvent) =>
  a.clock - b.clock || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);

// Validate the entire revision graph before opening a write transaction.
// Derive heads and all surviving branches. Arrival order, client clocks
// and cached search or pairing state do not enter the backup.
function index(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 3 ||
    !("version" in value) ||
    value.version !== 1 ||
    !("savedAt" in value) ||
    typeof value.savedAt !== "number" ||
    !Number.isSafeInteger(value.savedAt) ||
    value.savedAt < 0 ||
    value.savedAt > 8589934591999 ||
    !("events" in value) ||
    !Array.isArray(value.events) ||
    !value.events.length ||
    value.events.length > maxRecords
  )
    throw bad();
  const events = new Map<string, JournalEvent>();
  const heads = new Map<string, { event: JournalEvent; count: number; tips: Set<string> }>();
  const objects = new Map<string, Asset>();
  let previous: JournalEvent | undefined;
  for (const raw of value.events) {
    const e = parseEvent(raw);
    if (events.has(e.id) || (previous && order(previous, e) >= 0)) throw bad();
    previous = e;
    validateParents(
      e,
      e.parents.map((id) => {
        const parent = events.get(id);
        if (!parent) throw bad();
        return parent;
      }),
    );
    events.set(e.id, e);
    let head = heads.get(e.message);
    if (!head) {
      head = { event: e, count: 0, tips: new Set() };
      heads.set(e.message, head);
    }
    if (compareRevisions(e, head.event) > 0) head.event = e;
    head.count++;
    head.tips.add(e.id);
    for (const key of e.parents) head.tips.delete(key);
    for (const ref of references(e)) {
      const old = objects.get(ref.digest);
      const markdown = ref.type === "text/markdown";
      if (old) {
        if (old.ref.size !== ref.size) throw bad();
        old.markdown ||= markdown;
      } else {
        if (objects.size >= maxRecords) throw bad();
        const ext = extensions.get(ref.type) ?? "bin";
        objects.set(ref.digest, { ref, markdown, path: "files/" + ref.digest + "." + ext });
      }
    }
  }
  const assets = [...objects.values()].sort((a, b) => (a.ref.digest < b.ref.digest ? -1 : 1));
  return { events, heads, assets, savedAt: value.savedAt };
}
type Contents = ReturnType<typeof index>;
function info({ savedAt, heads, events, assets }: Contents, digest: string): BackupInfo {
  return { savedAt, entries: heads.size, revisions: events.size, files: assets.length, digest };
}
function checkMarkdown(file: Asset, data: ArrayBuffer) {
  if (file.markdown) utf8.decode(data);
}

export async function makeArchive(
  events: JournalEvent[],
  read: (ref: ObjectRef) => Promise<ArrayBuffer | undefined>,
  options: BackupOptions = {},
) {
  const { signal, progress } = options;
  const value = { version: 1, savedAt: Date.now(), events: events.sort(order) };
  const contents = index(value);
  const manifest = encoder.encode(JSON.stringify(value));
  if (manifest.length > maxMetadata) throw Error("This journal is too large for one backup.");
  const digest = await sha(manifest.buffer);
  const chunks: BlobPart[] = [];
  function add(path: string, bytes: Uint8Array<ArrayBuffer>) {
    chunks.push(
      header(path, bytes.length, value.savedAt),
      new Blob([bytes]),
      new Uint8Array(padding(bytes.length)),
    );
  }
  add("journal.json", manifest);
  add("journal.sha256", encoder.encode(digest + "\n"));
  let done = 0;
  progress?.(done, contents.assets.length);
  for (const file of contents.assets) {
    signal?.throwIfAborted();
    // The store verifies the digest and length against the snapshot.
    const data = await read(file.ref);
    if (!data) throw Error("Finish downloading all Journal files before backing up.");
    checkMarkdown(file, data);
    add(file.path, new Uint8Array(data));
    progress?.(++done, contents.assets.length);
  }
  signal?.throwIfAborted();
  chunks.push(new Uint8Array(block * 2));
  return { file: new Blob(chunks, { type: "application/x-tar" }), info: info(contents, digest) };
}

async function read(file: Blob, from: number, size: number) {
  const bytes = new Uint8Array(await file.slice(from, from + size).arrayBuffer());
  if (bytes.length !== size) throw bad();
  return bytes;
}
function equal(bytes: Uint8Array, expected: Uint8Array) {
  if (bytes.length !== expected.length || bytes.some((b, i) => b !== expected[i])) throw bad();
}

// JSON.parse keeps the last value for duplicate keys. Every key in the
// original UTF-8 must also appear after parsing, including escaped spellings.
// Punctuation inside quoted text (including Markdown) isn't structural.
function parseManifest(bytes: Uint8Array) {
  let fields = 0,
    quoted = false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 34) quoted = !quoted;
    else if (quoted && b === 92) i++;
    else if (!quoted && b === 58) fields++;
  }
  const raw: unknown = JSON.parse(utf8.decode(bytes));
  const contents = index(raw);
  // The schema now bounds nesting and object types.
  function count(value: unknown) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const v of value) count(v);
    } else
      for (const v of Object.values(value)) {
        fields--;
        count(v);
      }
  }
  count(raw);
  if (fields) throw bad();
  return contents;
}

export async function openArchive(file: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const first = await read(file, 0, block);
  const digits = String.fromCharCode(...first.subarray(124, 135));
  if (!/^[0-7]{11}$/.test(digits)) throw bad();
  const size = Number.parseInt(digits, 8);
  if (size > maxMetadata || size === 0 || file.size < total(size) + total(65) + block * 2)
    throw bad();
  const [manifest, seal] = await Promise.all([
    read(file, block, size),
    read(file, total(size), total(65)),
  ]);
  const digest = await sha(manifest.buffer);
  equal(seal.subarray(block, block + 65), encoder.encode(digest + "\n"));
  signal?.throwIfAborted();
  let contents: Contents;
  try {
    contents = parseManifest(manifest);
  } catch {
    throw bad();
  }
  const { assets, savedAt } = contents;
  equal(first, header("journal.json", size, savedAt));
  equal(seal.subarray(0, block), header("journal.sha256", 65, savedAt));
  const start = total(size) + total(65);
  const end = assets.reduce((n, asset) => n + total(asset.ref.size), start);
  if (
    file.size !== end + 2 * block ||
    seal.subarray(block + 65).some(Boolean) ||
    (await read(file, block + size, padding(size))).some(Boolean) ||
    (await read(file, end, 2 * block)).some(Boolean)
  )
    throw bad();
  return {
    contents,
    info: info(contents, digest),
    async *objects(options: BackupOptions = {}) {
      let at = start,
        done = 0;
      options.progress?.(done, assets.length);
      for (const asset of assets) {
        options.signal?.throwIfAborted();
        const { ref, path } = asset;
        const n = total(ref.size);
        const bytes = await read(file, at, n);
        equal(bytes.subarray(0, block), header(path, ref.size, savedAt));
        if (bytes.subarray(block + ref.size).some(Boolean)) throw bad();
        const data = bytes.buffer.slice(block, block + ref.size);
        if ((await sha(data)) !== ref.digest) throw Error("A file in this backup is damaged.");
        checkMarkdown(asset, data);
        yield { ref, data, markdown: asset.markdown };
        at += n;
        options.progress?.(++done, assets.length);
      }
    },
  };
}
