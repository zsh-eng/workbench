import type { Entry } from "./types";
import { pathKey } from "./records";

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

// Both Notes adapters have a live in-memory directory and immutable assets.
export abstract class NoteFiles {
  abstract live(): Entry[];
  abstract object(digest: string): Promise<Blob | undefined>;

  async list(folder?: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const all = this.live();
    if (!folder) return all;
    const prefix = pathKey(folder) + "/";
    return all.filter((file) => pathKey(file.path).startsWith(prefix));
  }
  async read(entry: Entry) {
    if (entry.asset) {
      const blob = await this.object(entry.asset.digest);
      if (!blob || blob.size !== entry.asset.size)
        throw Error("Attachment missing. Try syncing again.");
      return blob.slice(0, blob.size, mime(entry.path));
    }
    return new Blob([encodeNote(entry)], { type: "text/plain;charset=utf-8" });
  }
}
