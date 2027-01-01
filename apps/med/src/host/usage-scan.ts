import { newRead, readMore, readArchive, type Read } from "./session-usage";
import { resume, type Active, type Kind, type Stamp } from "./usage-hours";

/** A 53-bit hash of a request's ID: two FNV-1a hashes. */
export function hashOf(text: string) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995);
  }
  return (a >>> 0) * 0x200000 + ((b >>> 0) & 0x1fffff);
}

export interface FileInfo {
  path: string;
  kind: Kind;
  stamp: Stamp;
  archive: boolean;
}
// A rollout and its compressed or archived copy share the same totals.
function totalKey(file: FileInfo) {
  const name = file.path.split("/").at(-1)!;
  return name.startsWith("rollout-") ? name.replace(/\.zst$/, "") : file.stamp.file;
}
// Named response IDs survive Codex forks, just like Claude and Pi IDs.
// Only synthetic cumulative totals and ACP log positions are file-local.
export function requestKey(file: FileInfo, id: string, read: Read) {
  if (file.kind === "codex" && read.codex && id.startsWith(String(read.codex.file) + ":"))
    return hashOf(totalKey(file) + ":" + id.slice(id.indexOf(":") + 1));
  return hashOf((file.kind === "acp" ? file.stamp.file : file.kind) + "\n" + id);
}

export async function scan(file: FileInfo, previous?: Active) {
  const { kind, path, stamp, archive } = file;
  const canAppend =
    previous?.cursor &&
    !archive &&
    previous.identity === stamp.identity &&
    previous.size < stamp.size &&
    previous.modified <= stamp.modified;
  let prior = canAppend ? previous : undefined;
  let read = prior?.cursor ? resume(prior.cursor, prior.size) : newRead();
  if (archive) await readArchive(path, read, stamp.size);
  else await readMore(kind, path, read, "", stamp.size);
  if (prior) {
    // A duplicate or a final record replacing a provisional running total
    // needs the original amount. Recompute this file only, never subtract a guess.
    const old = new Set(prior.keys);
    if (
      !read.boundary ||
      [...read.requests.keys()].some((id) => old.has(requestKey(file, id, read))) ||
      [...(read.replacedTotals ?? [])].some((n) => old.has(hashOf(totalKey(file) + ":" + n))) ||
      (kind === "acp" && prior.cursor?.agent !== read.acp?.agent)
    ) {
      prior = undefined;
      read = newRead();
      await readMore(kind, path, read, "", stamp.size);
    }
  }
  if (!archive && read.offset !== stamp.size) throw new Error("Transcript changed while reading");
  return { read, prior };
}
