import { reconcileText } from "@workbench/markdown-editor/reconcile";
import { reference } from "../files";
import { checked, saveBlob, type Availability, type Library } from "../library";
import { newRow, noteFiles, type Catalog, type Note, type NoteHead } from "../model";
import { notePrefix, previewLimit } from "./text";
import { Writing } from "./document";
import type { Draft } from "./drafts";
import type { DraftImage } from "./attachments";
import type { Edition, FileRef } from "../model";

// A note is created and deleted through one metadata row. Editing never
// touches that row, so a concurrent edit cannot revive a deleted note.
// Each browser publishes one replaceable Loro snapshot per edited note.
// Different browsers write to different keys in Workbench's LWW store.
type Writer = { id: string; head: string };
async function writer(library: Library, id: string) {
  return library.raw.transaction("rw", { name: "noteWriters" }, async (tx) => {
    const writers = tx.table<Writer>("noteWriters");
    const current = await writers.get(id);
    if (current) return current.head;
    const head = crypto.randomUUID();
    await writers.put({ id, head });
    return head;
  });
}

async function history(library: Library, id: string) {
  return library.raw.transaction("r", [{ name: "notes" }, { name: "noteHeads" }], async (tx) => {
    const note = await tx.table<Note>("notes").get(id);
    const heads = (await tx.table<NoteHead>("noteHeads").byIndex("noteId", id)).filter(
      (h) => !h.isDeleted,
    );
    return { note, heads };
  });
}

const complete = (head: NoteHead, available: Map<string, Availability>) =>
  noteFiles(head).every((f) => available.has(f.id));

// Receiving a newer record and receiving its immutable file are separate
// operations. Keep the most recent readable revision per writer on this
// device so a cold offline start can still show and edit its known text.
async function readable(
  library: Library,
  heads: NoteHead[],
  available?: Map<string, Availability>,
): Promise<NoteHead[]> {
  const ready = available ?? library.snapshot().available;
  if (heads.every((h) => complete(h, ready))) return heads;
  if (!available) {
    // A just-committed local write can precede the React snapshot.
    const ids = heads.flatMap(noteFiles).map((f) => f.id);
    const local = await library.raw.table<Availability>("available").bulkGet(ids);
    const confirmed = new Map(ready);
    for (const row of local) if (row) confirmed.set(row.id, row);
    return readable(library, heads, confirmed);
  }
  const saved = await library.raw.table<NoteHead>("noteCopies").bulkGet(heads.map((h) => h.id));
  return heads.flatMap((h, i) => {
    if (complete(h, ready)) return [h];
    const earlier = saved[i];
    return earlier && earlier.noteId === h.noteId && complete(earlier, ready) ? [earlier] : [];
  });
}

async function remember(library: Library, heads: NoteHead[]) {
  if (!heads.length) return;
  const ids = heads.map((h) => h.id);
  await library.raw.transaction(
    "rw",
    [{ name: "noteCopies" }, { name: "noteHeads" }],
    async (tx) => {
      const copies = tx.table<NoteHead>("noteCopies");
      const [latest, saved] = await Promise.all([
        tx.table<NoteHead>("noteHeads").bulkGet(ids),
        copies.bulkGet(ids),
      ]);
      // Never overwrite a newer checkpoint after a slower tab finishes.
      const changed = heads.filter(
        (h, i) => latest[i]?.revision === h.revision && saved[i]?.revision !== h.revision,
      );
      if (changed.length) await copies.bulkPut(changed);
    },
  );
}

const missing = "The full note hasn’t arrived yet. Sync and try again.";
const removed = "This note was removed. Copy your writing before closing.";

export async function openWriting(
  library: Library,
  id: string,
  seed?: (note: Note, raw: string) => Promise<string>,
) {
  const { note, heads } = await history(library, id);
  if (!note || note.isDeleted) throw Error(removed);
  if (!heads.length) {
    if (note.markdown) throw Error(missing);
    const raw = note.fullText ? await (await library.file(note.fullText)).text() : note.body;
    return Writing.open(seed ? await seed(note, raw) : raw);
  }
  const writing = await Writing.open("");
  try {
    const known = await readable(library, heads);
    if (!known.length) throw Error(missing);
    await writing.receive(library, known);
    return writing;
  } catch (e) {
    writing.dispose();
    throw e;
  }
}

type Packet = Pick<NoteHead, "state" | "tail" | "chunks"> & { upload?: { blob: Blob; id: string } };
function encode(bytes: Uint8Array) {
  let chunk = "";
  for (const byte of bytes) chunk += String.fromCharCode(byte);
  return btoa(chunk);
}
async function packet(library: Library, writing: Writing, prior?: NoteHead): Promise<Packet> {
  // Small histories fit in a single row. Once a note needs a binary
  // snapshot, keep that immutable prefix and sync just its changing tail.
  // Seal a full tail as another immutable block, so autosave never creates
  // a new file for each small change to an already large document.
  // Periodically export a fresh base retaining all operation IDs. Bound
  // references too, so a long editing history can't exhaust a sync row.
  const known =
    prior &&
    typeof prior.state !== "string" &&
    JSON.stringify([prior.state, prior.chunks]).length <= 12000
      ? prior
      : undefined;
  let bytes: Uint8Array;
  if (known) {
    const base = await Writing.open("");
    try {
      await base.receive(library, [{ ...known, tail: undefined }]);
      const from = base.doc.version();
      try {
        bytes = writing.doc.export({ mode: "update", from });
      } finally {
        from.free();
      }
    } finally {
      base.dispose();
    }
  } else bytes = writing.snapshot();
  const room = Math.max(0, 38000 - JSON.stringify(known?.chunks ?? []).length);
  if (bytes.length <= room)
    return known
      ? { state: known.state, chunks: known.chunks, tail: encode(bytes) }
      : { state: encode(bytes) };
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" });
  const file = await reference(blob, "history.loro");
  const upload = { blob, id: file.id };
  return known
    ? { state: known.state, chunks: [...(known.chunks ?? []), file], upload }
    : { state: file, upload };
}

export async function persist(
  library: Library,
  id: string,
  writing: Writing,
  paperId?: string,
  resumed = false,
  notebook?: Draft["notebook"],
  pictures: DraftImage[] = [],
) {
  if (!writing.value().trim()) throw Error("Write something before saving a note.");
  // Own the bytes independently of the clipboard or source file. Hash
  // outside the transaction, then commit with the referencing note.
  const attachments: { id: string; blob: Blob; file: FileRef }[] = [];
  for (const picture of pictures) {
    const blob = new Blob([await picture.blob.arrayBuffer()], { type: picture.blob.type });
    attachments.push({ id: picture.id, blob, file: await reference(blob, picture.name) });
  }
  const slot = await writer(library, id);
  // Other tabs can use the same slot. Merge outside IndexedDB, then
  // compare the exact revision and retry if another tab won the race.
  for (let attempt = 0; attempt < 6; attempt++) {
    const { note, heads } = await history(library, id);
    // Two tabs may save the same locally recovered creation. They both
    // have its random note ID and must join one document. Never reuse a tombstone.
    if (paperId && note && resumed && note.paperId === paperId && note.markdown && !note.isDeleted)
      paperId = undefined;
    if (paperId && note) throw Error("A note with that ID already exists.");
    if (!paperId && (!note || note.isDeleted)) throw Error(removed);
    if (note?.markdown && !heads.length) throw Error(missing);
    const currentHeads = await readable(library, heads);
    const prior = heads.find((h) => h.id === slot);
    // A missing remote revision can be merged later. A missing revision
    // in our own slot must arrive before that key can safely be replaced.
    if (prior && !currentHeads.includes(prior)) throw Error(missing);
    if (!currentHeads.length && heads.length) throw Error(missing);
    await writing.receive(library, currentHeads);
    const { upload, ...encoded } = await packet(library, writing, prior);
    const now = Date.now();
    const next: NoteHead = {
      ...newRow(slot, prior?.createdAt ?? now, now),
      ...encoded,
      noteId: id,
      revision: crypto.randomUUID(),
    };
    checked("noteHeads", next);
    const saved = await library.db.transaction(
      "rw",
      [
        "notes",
        "noteHeads",
        "bytes",
        "available",
        ...(paperId && notebook ? ["papers", "folders", "links"] : []),
        ...(attachments.length ? ["editions"] : []),
      ].map((name) => ({ name })),
      async (tx) => {
        const headTable = tx.table<NoteHead>("noteHeads");
        const notes = tx.table<Note>("notes");
        const current = await notes.get(id);
        if (paperId && current) return false;
        if (!paperId && (!current || current.isDeleted)) throw Error(removed);
        const existing = await headTable.get(slot);
        if (existing?.revision !== prior?.revision) return false;
        if (paperId && notebook) {
          const papers = tx.table("papers");
          if (await papers.get(paperId)) throw Error("This note already has a page.");
          const first = writing
            .value()
            .trimStart()
            .split("\n", 1)[0]
            .replace(/^(?:[#>\s]+|[-+*] \[[ xX]\] |[-+*] )+/, "")
            .replace(/^!?\[([^\]]+)\]\([^)]+\)$/, "$1")
            .replace(/[*`~]/g, "")
            .trim();
          const title = Array.from(first || "Untitled note")
            .slice(0, 110)
            .join("");
          await papers.put({ ...newRow(paperId, now), title, authors: [], tags: [] });
          const folderId = notebook.folder;
          const folder =
            folderId &&
            (await tx.table<{ id: string; isDeleted?: boolean }>("folders").get(folderId));
          if (folder && !folder.isDeleted) {
            await tx
              .table("links")
              .put({ ...newRow(paperId + "." + folderId, now), paperId, folderId });
          }
        }
        if (paperId)
          await notes.put(
            checked("notes", {
              ...newRow(id, now),
              paperId,
              markdown: true,
              body: notePrefix(writing.value()),
            }),
          );
        for (const image of attachments) {
          const editions = tx.table<Edition>("editions");
          const existing = await editions.get(image.id);
          const parent = paperId ?? current!.paperId;
          if (
            existing &&
            (existing.isDeleted ||
              existing.paperId !== parent ||
              existing.attachment?.id !== image.file.id)
          )
            throw Error("This image changed. Insert it again before saving.");
          if (!existing)
            await editions.put(
              checked("editions", {
                ...newRow(image.id, now),
                paperId: parent,
                title: image.file.name,
                attachment: image.file,
              }),
            );
          if (!(await tx.table("available").get(image.file.id)))
            await saveBlob(tx, image.blob, image.file.id, false);
        }
        if (upload) await saveBlob(tx, upload.blob, upload.id, false);
        await headTable.put(next);
        return true;
      },
    );
    if (saved) {
      library.onWrite?.();
      return next.revision;
    }
  }
  throw Error("This note is changing in another tab. Save again to merge the latest changes.");
}

// The narrow whole-text API rejects blind replacement of a stale value.
// The interactive editor instead works on a live Writing instance.
export async function writeText(
  library: Library,
  id: string,
  body: string,
  base?: Note | { paperId: string },
) {
  body = body.replace(/\r\n?/g, "\n");
  if (!body.trim()) throw Error("Write something before saving a note.");
  if (!body.isWellFormed()) throw Error("This note contains an incomplete character.");
  const creating = base && !("body" in base);
  const writing = creating ? await Writing.open("") : await openWriting(library, id);
  try {
    const before = writing.value();
    if (
      base &&
      "body" in base &&
      before !==
        (base.fullText ? await (await library.file(base.fullText)).text() : base.body).replace(
          /\r\n?/g,
          "\n",
        )
    )
      throw Error("This note changed elsewhere. Reopen it to compare.");
    if (before === body) return;
    // Offline authors share the original character IDs. Replacing every
    // ID would make a later merge contain two full copies of the note.
    // Keep even short unchanged spans between two independent edits.
    if (before.length) reconcileText(writing.text, before, body);
    else writing.text.insert(0, body);
    writing.doc.commit();
    if (writing.value() !== body) throw Error("Could not apply the note edit.");
    await persist(library, id, writing, creating ? base.paperId : undefined);
  } finally {
    writing.dispose();
  }
}

const cache = new WeakMap<
  Library,
  Map<string, { revision: string; body: string; checkpoint?: boolean }>
>();
export async function project(
  library: Library,
  notes: Note[],
  heads: NoteHead[],
  available?: Map<string, Availability>,
  issues?: Map<string, string>,
) {
  let values = cache.get(library);
  if (!values) cache.set(library, (values = new Map()));
  const grouped = new Map<string, NoteHead[]>();
  for (const head of heads) {
    if (head.isDeleted) continue;
    const list = grouped.get(head.noteId) ?? [];
    list.push(head);
    grouped.set(head.noteId, list);
  }
  const output: Note[] = [];
  const successful: NoteHead[] = [];
  const prepared: { checkpoint?: boolean }[] = [];
  for (const note of notes) {
    let rows = grouped.get(note.id);
    const fallback = (reason: string) => {
      const saved = values.get(note.id);
      issues?.set(
        note.id,
        reason + (saved ? " Showing the last available text." : " Showing the original preview."),
      );
      if (saved) output.push({ ...note, body: saved.body, markdown: true, fullText: undefined });
      else output.push(note);
    };
    if (!rows) {
      if (note.markdown) {
        if (!available) throw Error(missing);
        fallback("Still waiting for the note history.");
      } else output.push(note);
      continue;
    }
    if (available && rows.some((h) => !complete(h, available))) {
      const partial = await readable(library, rows, available);
      if (!partial.length) {
        fallback("The latest changes haven’t downloaded.");
        continue;
      }
      issues?.set(note.id, "The latest changes haven’t downloaded. Showing the available edits.");
      rows = partial;
    }
    const revision = rows
      .map((h) => h.revision)
      .sort()
      .join("/");
    let entry = values.get(note.id);
    if (entry?.revision !== revision) {
      const value = await Writing.open("");
      try {
        await value.receive(library, rows);
        entry = { revision, body: value.value() };
        values.set(note.id, entry);
      } catch (error) {
        if (!available) throw error;
        // A damaged or partially restored note cannot lock the user out
        // of every other paper. Preserve all source records for recovery.
        fallback("Unable to read the latest changes.");
        continue;
      } finally {
        value.dispose();
      }
    }
    if (available && !entry.checkpoint) {
      successful.push(...rows);
      prepared.push(entry);
    }
    output.push({
      ...note,
      body: entry.body,
      markdown: true,
      fullText: undefined,
      updatedAt: Math.max(note.updatedAt, ...rows.map((h) => h.updatedAt)),
    });
  }
  if (successful.length) {
    try {
      await remember(library, successful);
      for (const entry of prepared) entry.checkpoint = true;
    } catch {
      for (const h of successful)
        if (!issues?.has(h.noteId))
          issues?.set(h.noteId, "Unable to cache a recovery copy. Check device storage.");
    }
  }
  return output;
}

export async function exportNotes(library: Library, data: Catalog) {
  const notes = await project(library, data.notes, data.noteHeads);
  for (const note of notes) {
    if (!note.markdown || note.body.length <= previewLimit) continue;
    const blob = new Blob([note.body], { type: "text/markdown" });
    const ref = await reference(blob, note.id + ".md");
    library.derived.set(ref, blob);
    note.body = notePrefix(note.body);
    note.fullText = ref;
  }
  return notes;
}
