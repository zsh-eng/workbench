import { LoroDoc, type ImportStatus, type LoroEventBatch } from "loro-crdt/web";
import init from "loro-crdt/web/loro_wasm.js";
import binary from "loro-crdt/web/loro_wasm_bg.wasm?url";
import type { Library } from "../library";
import { noteFiles, type NoteHead, type Catalog, type FileRef } from "../model";
import { notePrefix, previewLimit } from "./text";
import { verifyBlob, type Materials } from "../files";

// This module is already lazy. Keep the bindings and URL with it, since a
// failed second dynamic import can stay rejected for the lifetime of the tab.
// Only the versioned WASM fetch runs on first use and can be retried.
async function loadEngine() {
  // Both entrypoints wrap the same API with separate nominal WASM types.
  if (import.meta.env?.SSR ?? typeof window === "undefined")
    return (await import("loro-crdt/nodejs")).LoroDoc as unknown as typeof LoroDoc;
  await init({ module_or_path: binary });
  return LoroDoc;
}
let loading: ReturnType<typeof loadEngine> | undefined;

type Reader = Pick<Library, "file">;
function decode(value: string) {
  return Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
}
async function bytes(library: Reader, head: NoteHead) {
  if (typeof head.state === "string") {
    if (head.chunks || head.tail) throw Error("Invalid inline note history.");
    return [decode(head.state)];
  }
  const parts = await Promise.all(
    noteFiles(head).map(
      async (ref) => new Uint8Array(await (await library.file(ref)).arrayBuffer()),
    ),
  );
  return head.tail ? [...parts, decode(head.tail)] : parts;
}

function requireComplete(status: ImportStatus) {
  if (status.pending?.size) throw Error("Part of the note history is missing.");
}

export class Writing {
  readonly text;
  private constructor(
    readonly doc: LoroDoc,
    private seen = new Set<string>(),
  ) {
    this.text = doc.getText("markdown");
  }
  static prepare() {
    return (loading ??= loadEngine().catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
  }
  static async open(initial: string, encoded?: Uint8Array) {
    const Document = await Writing.prepare();
    const value = new Writing(new Document());
    if (encoded) {
      try {
        requireComplete(value.doc.import(encoded));
      } catch (error) {
        value.dispose();
        throw error;
      }
    } else if (initial) {
      // Independent first edits of an imported note must share the same
      // insertion identities, even across CRLF and LF sources. Different
      // versions of an imported file must never reuse operation IDs.
      initial = initial.replace(/\r\n?/g, "\n");
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(initial));
      const peer = value.doc.peerIdStr;
      value.doc.setPeerId(new DataView(hash).getBigUint64(0) >> 1n);
      value.text.insert(0, initial);
      value.doc.commit();
      value.doc.setPeerId(peer);
    }
    return value;
  }
  needs(head: NoteHead) {
    return !head.isDeleted && !this.seen.has(head.revision);
  }
  async receive(
    library: Reader,
    heads: NoteHead[],
    editor?: { ready: () => boolean; update: (event: LoroEventBatch) => void },
  ) {
    const fresh = heads.filter((head) => this.needs(head));
    if (!fresh.length) return;
    const packets = await Promise.all(fresh.map((h) => bytes(library, h)));
    // An IME session can start while we are reading a file. Leave these
    // revisions unseen until the editor can apply their text changes.
    if (editor && !editor.ready()) return;
    // Import emits events synchronously. Avoid computing and copying text
    // deltas back out of WASM on every local keystroke, paste and undo.
    const stop = editor && this.doc.subscribe(editor.update);
    try {
      requireComplete(this.doc.importBatch(packets.flat()));
      for (const head of fresh) this.seen.add(head.revision);
    } finally {
      stop?.();
    }
  }
  // A full update contains every operation and imports on its own. Private
  // checkpoints don't need the extra materialized state in a sync snapshot.
  draft() {
    return this.doc.isShallow() ? this.snapshot() : this.doc.export({ mode: "update" });
  }
  fork() {
    return new Writing(this.doc.fork(), new Set(this.seen));
  }
  // A racing tab can contribute operations during persist. Only skip the
  // resulting echo when this editor already includes all those operations.
  acknowledge(revision: string, saved: Writing) {
    if (this.doc.cmpWithFrontiers(saved.doc.frontiers()) >= 0) this.seen.add(revision);
  }
  snapshot() {
    return this.doc.export({ mode: "snapshot" });
  }
  value() {
    return this.text.toString();
  }
  dispose() {
    this.text.free();
    this.doc.free();
  }
}

export async function verifyHistories(data: Catalog, files: Materials) {
  const histories = new Map<string, NoteHead[]>();
  const versions = new Set<string>();
  for (const head of data.noteHeads) {
    if (versions.has(head.revision)) throw Error("Duplicate note revision.");
    versions.add(head.revision);
    if (head.isDeleted) continue;
    const group = histories.get(head.noteId) ?? [];
    group.push(head);
    histories.set(head.noteId, group);
  }
  async function file(ref: FileRef) {
    const blob = files.get(ref.id);
    if (!blob) throw Error("Missing note file.");
    await verifyBlob(ref, blob);
    return blob;
  }
  for (const note of data.notes) {
    const heads = histories.get(note.id);
    if (!heads) {
      if (note.markdown) throw Error("Missing note history for " + note.id);
      continue;
    }
    const doc = await Writing.open("");
    try {
      await doc.receive({ file }, heads);
      const text = note.fullText ? await (await file(note.fullText)).text() : note.body;
      if (
        !note.markdown ||
        doc.value() !== text ||
        // Keep old exports readable if the original UTF-16 slice cut a pair.
        (note.fullText &&
          note.body !== notePrefix(text) &&
          note.body !== text.slice(0, previewLimit))
      )
        throw Error("Markdown does not match its history.");
    } catch (error) {
      throw Error("Invalid note history for " + note.id, { cause: error });
    } finally {
      doc.dispose();
    }
  }
}
