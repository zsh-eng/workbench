import { checkSyncValueSize } from "@zsh-eng/local-sync";
import { empty, references, schemas, tables, type Catalog, type FileRef } from "./model";
import { MAX_FILE, verifyBlob } from "./files";

// JSON manifest first, then uncompressed immutable files in first-reference
// order. Slice one at a time so a library can be much larger than the heap.
const magic = "PAPERS02";
const legacy = "PAPERS01";
const maxHeader = 96 * 1024 * 1024;
const encoder = new TextEncoder();
export function validate(catalog: unknown): Catalog {
  if (!catalog || typeof catalog !== "object") throw Error("Invalid library index.");
  const data = empty();
  for (const name of tables) {
    // Earlier archives predate replicated note histories.
    if (name === "noteHeads" && !Object.hasOwn(catalog, name)) continue;
    const input = (catalog as Record<string, unknown>)[name];
    if (!Array.isArray(input)) throw Error("Missing " + name + " table.");
    const seen = new Set<string>();
    for (const entry of input) {
      const row = schemas[name].parse(entry);
      if (seen.has(row.id)) throw Error("Duplicate " + name + " entry " + row.id);
      seen.add(row.id);
      checkSyncValueSize(JSON.stringify({ ...row, isDeleted: !!row.isDeleted }), row.id);
      (data[name] as unknown[]).push(row);
    }
  }
  const papers = new Set(data.papers.map((p) => p.id));
  const notes = new Set(data.notes.map((n) => n.id));
  for (const head of data.noteHeads)
    if (!notes.has(head.noteId)) throw Error("No note for " + head.id);
  const editable = new Set(data.noteHeads.filter((h) => !h.isDeleted).map((h) => h.noteId));
  for (const note of data.notes)
    if (note.markdown && !editable.has(note.id)) throw Error("Missing note history for " + note.id);
  const folders = new Set(data.folders.map((f) => f.id));
  const editions = new Map(data.editions.map((e) => [e.id, e.paperId]));
  for (const row of [...data.editions, ...data.marks, ...data.notes, ...data.links]) {
    if (!papers.has(row.paperId)) throw Error("No paper for " + row.id);
  }
  for (const e of data.editions)
    if (e.selectedVersion && !e.versions?.some((v) => v.file.id === e.selectedVersion))
      throw Error("Missing article version for " + e.id);
  for (const m of data.marks)
    if (editions.get(m.editionId) !== m.paperId) throw Error("Mismatched edition for " + m.id);
  for (const l of data.links)
    if (!folders.has(l.folderId)) throw Error("Missing folder for " + l.id);
  for (const pos of data.positions) {
    if (!papers.has(pos.id) || (pos.editionId !== pos.id && editions.get(pos.editionId) !== pos.id))
      throw Error("Invalid reading position for " + pos.id);
    const seen = new Set([pos.editionId]);
    for (const other of pos.others ?? []) {
      if (seen.has(other.editionId) || editions.get(other.editionId) !== pos.id)
        throw Error("Invalid attachment bookmark for " + pos.id);
      seen.add(other.editionId);
    }
  }
  for (const file of references(data).values())
    if (file.size > MAX_FILE) throw Error("File is too large: " + file.name);
  return data;
}
export async function header(catalog: Catalog) {
  const bytes = encoder.encode(JSON.stringify(validate(catalog)));
  if (bytes.length > maxHeader) throw Error("Library index is too large.");
  const preamble = new Uint8Array(12);
  preamble.set(encoder.encode(magic));
  new DataView(preamble.buffer).setUint32(8, bytes.length);
  const checksum = await crypto.subtle.digest("SHA-256", bytes);
  return new Blob([preamble, bytes, checksum]);
}
type Progress = (done: number, total: number) => void;
export async function pack(
  data: Catalog,
  read: (file: FileRef) => Promise<Blob>,
  progress?: Progress,
) {
  const files = references(data);
  const chunks: Blob[] = [await header(data)];
  for (const file of files.values()) {
    const blob = await read(file);
    await verifyBlob(file, blob);
    chunks.push(blob);
    progress?.(chunks.length - 1, files.size);
  }
  return new Blob(chunks, { type: "application/octet-stream" });
}
export async function unpack(archive: Blob) {
  const prefix = await archive.slice(0, 12).arrayBuffer();
  const version = new TextDecoder().decode(prefix.slice(0, 8));
  if (prefix.byteLength !== 12 || (version !== magic && version !== legacy))
    throw Error("This file isn't a Papers library.");
  const len = new DataView(prefix).getUint32(8);
  if (len > maxHeader || len + 12 > archive.size) throw Error("Invalid library index size.");
  const bytes = await archive.slice(12, 12 + len).arrayBuffer();
  let start = 12 + len;
  if (version === magic) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const checksum = new Uint8Array(
      await archive.slice(start, start + digest.length).arrayBuffer(),
    );
    if (digest.some((v, i) => checksum[i] !== v))
      throw Error("Library index checksum failed. Choose an intact backup.");
    start += digest.length;
  }
  const data = validate(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  const files = new Map<string, Blob>();
  for (const f of references(data).values()) {
    if (f.size > MAX_FILE || start + f.size > archive.size)
      throw Error("Missing or oversized file: " + f.name);
    files.set(f.id, archive.slice(start, start + f.size, f.type));
    start += f.size;
  }
  if (start !== archive.size) throw Error("Unexpected trailing data in library.");
  if (data.noteHeads.length) {
    const { verifyHistories } = await import("./notes/document");
    await verifyHistories(data, files);
  }
  return { data, files, legacy: version === legacy };
}
