// Same framed archive as scripts/hub-backup.ts. Browser WebCrypto digests a
// complete ArrayBuffer. Direct larger libraries to the streaming hub command.
import { magic, header, checkpointReader, type RestorePoint } from "./archive-format";
import type { Vault } from "./store";
import { sha, validateEntry } from "./records";
import type { Entry } from "./types";
import { validateSettings, type Settings } from "./settings";

const max = 256 * 1024 * 1024;
const invalid = () => Error("Incomplete, corrupt or unsupported vault backup.");
const large = () => Error("For archives over 256 MiB use the streaming Damai hub backup commands.");
const encoder = new TextEncoder();
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
const binary = (digest: string) => new Uint8Array(digest.match(/../g)!.map((x) => parseInt(x, 16)));

export async function archive(vault: Vault, settings: Settings, signal?: AbortSignal) {
  const { rows, checkpoints } = await vault.exportRows();
  const parts: BlobPart[] = [encoder.encode(magic)];
  let total = magic.length + 32;
  function frame(prefix: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer> | Blob) {
    const n = data instanceof Blob ? data.size : data.byteLength;
    total += prefix.length + 4 + n;
    if (total > max) throw large();
    const length = new DataView(new ArrayBuffer(4));
    length.setUint32(0, n);
    parts.push(prefix, length.buffer, data);
  }
  const info = encoder.encode(
    JSON.stringify({
      source: crypto.randomUUID(),
      revision: 0,
      settings: validateSettings(settings),
    }),
  );
  if (encoder.encode(JSON.stringify(settings)).length > 65536)
    throw Error("Settings exceed the archive limit.");
  frame(new Uint8Array(), info);
  const seen = new Set<string>();
  for (const { asset } of rows) {
    if (!asset || seen.has(asset.digest)) continue;
    signal?.throwIfAborted();
    const file = await vault.object(asset.digest);
    if (
      !file ||
      file.size !== asset.size ||
      file.size > 128 * 1024 * 1024 ||
      (await sha(await file.arrayBuffer())) !== asset.digest
    )
      throw Error("Missing or damaged attachment.");
    frame(new Uint8Array([1, ...binary(asset.digest)]), file);
    seen.add(asset.digest);
  }
  for (const entry of rows) {
    signal?.throwIfAborted();
    frame(new Uint8Array([2]), encoder.encode(JSON.stringify(await validateEntry(entry))));
  }
  const checked = checkpointReader(new Set(rows.filter((r) => r.kind === "note").map((r) => r.id)));
  for (const point of checkpoints)
    frame(new Uint8Array([3]), encoder.encode(JSON.stringify(checked(point))));
  const body = new Blob(parts);
  const digest = await crypto.subtle.digest("SHA-256", await body.arrayBuffer());
  signal?.throwIfAborted();
  return new Blob([body, digest], { type: "application/octet-stream" });
}

export async function readArchive(file: Blob, signal?: AbortSignal) {
  if (file.size > max) throw large();
  if (file.size < magic.length + 36) throw invalid();
  const data = new Uint8Array(await file.arrayBuffer());
  const end = data.byteLength - 32;
  const digest = await crypto.subtle.digest("SHA-256", data.subarray(0, end));
  if (hex(new Uint8Array(digest)) !== hex(data.subarray(end))) throw invalid();
  let at = 0;
  function take(n: number) {
    if (at + n > end) throw invalid();
    const bytes = data.subarray(at, at + n);
    at += n;
    return bytes;
  }
  function frame(limit: number) {
    const n = new DataView(data.buffer, take(4).byteOffset, 4).getUint32(0);
    if (n > limit) throw invalid();
    return take(n);
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  if (decoder.decode(take(magic.length)) !== magic) throw invalid();
  const info = header.parse(JSON.parse(decoder.decode(frame(128 * 1024))));
  const settings = validateSettings(info.settings);
  if (encoder.encode(JSON.stringify(settings)).length > 65536) throw invalid();
  const ids = new Set<string>();
  const notes = new Set<string>();
  const checked = checkpointReader(notes);
  const checkpoints: RestorePoint[] = [];
  const entries: Entry[] = [],
    files = new Map<string, Blob>();
  while (at < end) {
    signal?.throwIfAborted();
    const tag = take(1)[0];
    if (tag === 1 && !ids.size) {
      const hash = hex(take(32));
      const bytes = frame(128 * 1024 * 1024);
      if (
        files.has(hash) ||
        hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))) !== hash
      )
        throw invalid();
      files.set(hash, new Blob([bytes]));
    } else if (tag === 2 && !checkpoints.length) {
      const entry = await validateEntry(JSON.parse(decoder.decode(frame(max))));
      if (
        ids.has(entry.id) ||
        (entry.asset && files.get(entry.asset.digest)?.size !== entry.asset.size)
      )
        throw invalid();
      entries.push(entry);
      ids.add(entry.id);
      if (entry.kind === "note") notes.add(entry.id);
    } else if (tag === 3) {
      checkpoints.push(checked(JSON.parse(decoder.decode(frame(max)))));
    } else throw invalid();
  }
  return { settings, entries, files, checkpoints };
}
