import { reconcileText } from "@workbench/markdown-editor/reconcile";
import type { Cursor, LoroDoc, VersionVector } from "loro-crdt/web";
import { z } from "zod/mini";
import { plugin } from "../plugins";
import type { Entry, Stamp } from "./types";

const stamp = z.object({
  n: z.int().check(z.nonnegative()),
  actor: z.string().check(z.minLength(1), z.maxLength(128)),
});
const record = z.object({
  id: z.uuid(),
  path: z.string(),
  kind: z.enum(["note", "asset"]),
  text: z.string(),
  createdAt: z.int(),
  updatedAt: z.int(),
  nameAt: stamp,
  trashAt: stamp,
  editedAt: stamp,
  deleted: z.boolean(),
  snapshot: z.optional(z.string()),
  encoding: z.optional(
    z.object({
      bom: z.boolean(),
      eol: z.enum(["lf", "crlf", "cr"]),
      endings: z.optional(z.string().check(z.regex(/^[012]*$/))),
    }),
  ),
  asset: z.optional(
    z.object({
      digest: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
      size: z.int().check(z.nonnegative()),
      type: z.string().check(z.maxLength(150)),
    }),
  ),
});

// Keep the original path spelling, including Unicode composition. A separate
// comparison key catches collisions on common case-insensitive filesystems.
export const dependencyFolder = (name: string) => name === "node_modules" || name === "__pycache__";
// Already-saved paths remain readable and exportable under the earlier rules.
// Newly named files cannot live under a folder skipped by the importers.
export function reservedPath(path: string) {
  return path.split("/").slice(0, -1).some(dependencyFolder);
}
export function validPath(path: string, existing = false) {
  if (
    !path ||
    /^[a-zA-Z]:/.test(path) ||
    /[\p{Cc}\\]/u.test(path) ||
    path
      .split("/")
      .some(
        (segment, i, all) =>
          !segment.trim() ||
          (!existing && i < all.length - 1 && dependencyFolder(segment)) ||
          /^\./.test(segment) ||
          segment.trimEnd().endsWith(".") ||
          (i === all.length - 1 && segment.endsWith(" ")),
      )
  ) {
    throw Error("Use a relative path with visible file and folder names.");
  }
  return path;
}
export const pathKey = (path: string) => path.normalize("NFC").toLowerCase();
export const isNotePath = (path: string) => /\.(?:md|markdown|txt)$/i.test(path);
export function displayName(path: string) {
  return (path.split("/").pop() ?? path).replace(/\.(md|markdown|txt)$/i, "");
}
import { directory } from "@workbench/markdown-live/paths";
export { directory };
export function notePath(path: string) {
  const file = path.trim();
  if (!file) throw Error("Enter a note name.");
  return validPath(isNotePath(file) ? file : file + ".md");
}
export async function sha(bytes: ArrayBuffer) {
  const data = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newNote(path: string, text: string, actor: string, now = Date.now()): Entry {
  const initial = { n: 1, actor };
  return {
    id: crypto.randomUUID(),
    path: notePath(path),
    kind: "note",
    text: text.replace(/\r\n?/g, "\n"),
    createdAt: now,
    updatedAt: now,
    nameAt: initial,
    trashAt: initial,
    editedAt: initial,
    deleted: false,
  };
}
export function newAsset(
  path: string,
  asset: NonNullable<Entry["asset"]>,
  actor: string,
  now = Date.now(),
): Entry {
  if (isNotePath(path)) throw Error("Choose a non-Markdown asset name.");
  const initial = { n: 1, actor };
  return {
    id: crypto.randomUUID(),
    path: validPath(path),
    kind: "asset",
    text: "",
    asset,
    createdAt: now,
    updatedAt: now,
    nameAt: initial,
    trashAt: initial,
    editedAt: initial,
    deleted: false,
  };
}
function next(a: Entry, actor: string) {
  return { n: Math.max(a.editedAt.n, a.nameAt.n, a.trashAt.n) + 1, actor };
}
export function renameEntry(a: Entry, path: string, actor: string, now = Date.now()): Entry {
  validPath(path);
  if ((a.kind === "note") !== isNotePath(path)) throw Error("Keep the file type when renaming.");
  return a.path === path
    ? a
    : { ...a, path, nameAt: next(a, actor), updatedAt: Math.max(a.updatedAt, now) };
}
export function trashEntry(a: Entry, deleted: boolean, actor: string, now = Date.now()): Entry {
  return a.deleted === deleted
    ? a
    : { ...a, deleted, trashAt: next(a, actor), updatedAt: Math.max(a.updatedAt, now) };
}

export class EngineUnavailable extends Error {
  constructor(cause: unknown) {
    super("The editing engine couldn’t load. Damai will retry.", { cause });
  }
}

// Resolve the browser module only in Vite. The CLI and server run this
// file directly in Bun, where the browser-only WASM URL is not a module.
const loadWeb = plugin("loro", () => {
  if (import.meta.env.MODE === "desktop") throw Error("Desktop sync requires the native plugin.");
  const browser = import.meta.glob<typeof import("./web-engine")>("./web-engine.ts");
  return browser["./web-engine.ts"]();
});

// Load just the JS bindings alongside the managed provider. WebKit can
// block module requests on the first offline edit. The browser may also
// cache failed JS imports. Surface the normal reload/recovery screen
// before accepting edits if a required module is missing.
export function prepareLoro() {
  if (import.meta.env?.SSR ?? typeof window === "undefined") return;
  return loadWeb().catch((cause) => {
    throw Error("Couldn’t load the editing engine. Reconnect and try again.", { cause });
  });
}

async function engine() {
  if (import.meta.env?.SSR ?? typeof window === "undefined")
    return (await import("loro-crdt/nodejs")) as unknown as {
      LoroDoc: typeof LoroDoc;
      Cursor: typeof Cursor;
      VersionVector: typeof VersionVector;
    };

  try {
    return await (await loadWeb()).load();
  } catch (error) {
    throw new EngineUnavailable(error);
  }
}
let loading: ReturnType<typeof engine> | undefined;
export function unpack(data: string) {
  // Avoid the iterator's intermediate array of one value per byte when
  // opening a large snapshot in an editor or a separate preview worker.
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function pack(data: Uint8Array) {
  const chunks: string[] = [];
  for (let i = 0; i < data.length; i += 8192)
    chunks.push(String.fromCharCode(...data.subarray(i, i + 8192)));
  return btoa(chunks.join(""));
}

// Loro's second-resolution timestamps can be inherited by an untimed edit
// or advanced by another device's clock. A tagged change message records
// the actual local save time without adding a record field or a second write.
const editTime = "damai:edit:";
export function knownTime(value: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 ? value : undefined;
}
export function savedAt(message?: string) {
  if (message?.startsWith(editTime)) return knownTime(Number(message.slice(editTime.length)));
}

export async function initialPeer(id: string, text: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id + "\0" + text));
  return new DataView(hash).getBigUint64(0) >> 1n;
}

export async function openNote(a: Pick<Entry, "kind" | "id" | "text" | "snapshot">) {
  if (a.kind !== "note") throw Error("Expected a note.");
  const bindings = await (loading ??= engine().catch((error: unknown) => {
    loading = undefined;
    throw error;
  }));
  const doc = new bindings.LoroDoc();
  const text = doc.getText("markdown");
  try {
    if (a.snapshot) {
      const result = doc.import(unpack(a.snapshot));
      if (result.pending?.size || text.toString() !== a.text)
        throw Error("The note and its history disagree.");
    } else if (a.text) {
      // Two offline first edits must start with identical insertion IDs.
      // Include the immutable record id, never assign this peer to edits.
      const peer = doc.peerIdStr;
      doc.setPeerId(await initialPeer(a.id, a.text));
      text.insert(0, a.text);
      doc.commit();
      doc.setPeerId(peer);
    }
  } catch (error) {
    text.free();
    doc.free();
    throw error;
  }
  return {
    doc,
    text,
    decodeVersion(value: string) {
      return bindings.VersionVector.decode(unpack(value));
    },
    decodeCursor(value: string) {
      return bindings.Cursor.decode(unpack(value));
    },
    close() {
      text.free();
      doc.free();
    },
  };
}
export function parseMetadata(data: unknown) {
  const a = record.parse(data);
  validPath(a.path, true);
  if ((a.kind === "note") !== isNotePath(a.path)) throw Error("Unexpected file type.");
  return a;
}
export async function validateEntry(data: unknown): Promise<Entry> {
  const a = parseMetadata(data);
  if (a.kind === "asset") {
    if (!a.asset || a.text || a.snapshot !== undefined || a.encoding)
      throw Error("Invalid attachment.");
  } else {
    if (
      a.asset ||
      a.text.includes("\r") ||
      !a.text.isWellFormed() ||
      (a.editedAt.n > 1 && !a.snapshot)
    )
      throw Error("Invalid note.");
    if (a.snapshot !== undefined) {
      if (!a.snapshot) throw Error("Incomplete history.");
      (await openNote(a)).close();
    }
  }
  return a;
}
// UTF-16 ranges in the base and the final text. The draft already
// contains both strings, so even a large paste needs only four offsets.
export type Edit = [from: number, to: number, start: number, end: number];

export async function changeText(
  a: Entry,
  text: string,
  actor: string,
  now = Date.now(),
  edits?: Edit[],
): Promise<Entry> {
  text = text.replace(/\r\n?/g, "\n");
  if (a.kind !== "note") throw Error("Expected a note.");
  // Deleting one of two equal lines and appending a new one leaves
  // the same string. Dropping those explicit edits would let a stale
  // offline delete erase a different line after the next merge.
  if (text === a.text && !edits?.some(([from, to, start, end]) => from !== to || start !== end))
    return a;
  if (!text.isWellFormed()) throw Error("Incomplete Unicode character.");
  const writing = await openNote(a);
  try {
    // Only whole-text callers and older journals lack edit positions.
    // Re-diffing editor text could delete the wrong one of two equal lines.
    // Refinement can replace a short unchanged word between two edits,
    // discarding the IDs used by offline insertions and live cursors.
    if (!edits) reconcileText(writing.text, a.text, text);
    else
      for (let [from, to, start, end] of edits) {
        // A DOM diff can replace only the low half of a pair. Include its
        // unchanged partner on both sides before crossing the WASM boundary.
        if (/[\udc00-\udfff]/.test(a.text[from] ?? "")) {
          from--;
          start--;
        }
        if (/[\udc00-\udfff]/.test(a.text[to] ?? "")) {
          to++;
          end++;
        }
        // Earlier operations have already shifted the rest of the text.
        if (to > from) writing.text.delete(start, to - from);
        if (end > start) writing.text.insert(start, text.slice(start, end));
      }
    writing.doc.commit({ timestamp: Math.floor(now / 1000), message: editTime + now });
    if (writing.text.toString() !== text) throw Error("Could not apply the change.");
    return {
      ...a,
      text,
      snapshot: pack(writing.doc.export({ mode: "snapshot" })),
      editedAt: next(a, actor),
      updatedAt: Math.max(a.updatedAt, now),
    };
  } finally {
    writing.close();
  }
}
function newer(a: Stamp, b: Stamp) {
  return a.n > b.n || (a.n === b.n && a.actor > b.actor);
}

// The text delta from a Loro import can leave several unchanged spans.
// Keep only their boundaries. Transmitting or retaining the inserted text
// again would duplicate parts of the note.
function importSnapshot(
  writing: Awaited<ReturnType<typeof openNote>>,
  snapshot: string,
  edits?: Edit[],
) {
  const id = writing.text.id;
  const stop =
    edits &&
    writing.doc.subscribe(({ events }) => {
      for (const event of events) {
        if (event.target !== id || event.diff.type !== "text") continue;
        let before = 0,
          after = 0;
        for (const op of event.diff.diff) {
          if (op.retain) {
            before += op.retain;
            after += op.retain;
          } else {
            const from = before,
              start = after;
            before += op.delete ?? 0;
            after += op.insert?.length ?? 0;
            const last = edits.at(-1);
            if (last && last[1] === from) {
              last[1] = before;
              last[3] = after;
            } else edits.push([from, before, start, after]);
          }
        }
      }
    });
  try {
    const status = writing.doc.import(unpack(snapshot));
    if (status.pending?.size) throw Error("Incomplete remote history.");
    return status.success.size;
  } finally {
    stop?.();
  }
}

// A draft racing a pull is on a different branch from the indexed row.
// Compute the delta from what that one editor actually displayed.
export async function incomingEdits(draft: Entry, latest: Entry) {
  if (!latest.snapshot) return;
  const writing = await openNote(draft);
  try {
    const edits: Edit[] = [];
    importSnapshot(writing, latest.snapshot, edits);
    if (writing.text.toString() === latest.text) return edits;
  } finally {
    writing.close();
  }
}

// Content, location and deletion are independent. A late edit can improve
// the recovery copy in Trash, but cannot resurrect a deleted note.
export async function mergeEntries(a: Entry, b: Entry, edits?: Edit[]): Promise<Entry> {
  if (
    a.id !== b.id ||
    a.kind !== b.kind ||
    a.createdAt !== b.createdAt ||
    a.asset?.digest !== b.asset?.digest
  )
    throw Error("Incompatible file histories.");
  const rename = newer(b.nameAt, a.nameAt),
    trash = newer(b.trashAt, a.trashAt),
    edit = newer(b.editedAt, a.editedAt);
  let text = a.text,
    snapshot = a.snapshot;
  if (b.snapshot && b.snapshot !== a.snapshot) {
    if (!a.snapshot) {
      text = b.text;
      snapshot = b.snapshot;
    } else {
      const writing = await openNote(a);
      try {
        if (importSnapshot(writing, b.snapshot, edits)) {
          text = writing.text.toString();
          snapshot = pack(writing.doc.export({ mode: "snapshot" }));
        }
      } finally {
        writing.close();
      }
    }
  } else if (!a.snapshot && !b.snapshot && a.text !== b.text)
    throw Error("The original text differs between copies.");
  if (!rename && !trash && !edit && snapshot === a.snapshot && a.updatedAt >= b.updatedAt) return a;
  return {
    ...a,
    text,
    snapshot,
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    ...(rename ? { path: b.path, nameAt: b.nameAt } : {}),
    ...(trash ? { deleted: b.deleted, trashAt: b.trashAt } : {}),
    ...(edit ? { editedAt: b.editedAt } : {}),
  };
}
