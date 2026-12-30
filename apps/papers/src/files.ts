import xxhash from "xxhash-wasm";
import type { FileRef } from "./model";

let api: ReturnType<typeof xxhash> | undefined;
export const MAX_FILE = 100 * 1024 * 1024;

export async function fileId(blob: Blob) {
  if (blob.size > MAX_FILE) throw Error("Files must be 100 MB or smaller.");
  api ??= xxhash();
  const digest = (await api).create64();
  const chunk = 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += chunk) {
    const part = blob.size <= chunk ? blob : blob.slice(offset, offset + chunk);
    digest.update(new Uint8Array(await part.arrayBuffer()));
  }
  return "xxh64:" + digest.digest().toString(16).padStart(16, "0");
}
export async function reference(blob: Blob, name: string): Promise<FileRef> {
  return {
    id: await fileId(blob),
    type: blob.type || "application/octet-stream",
    name,
    size: blob.size,
  };
}
export async function verifyBlob(file: FileRef, blob: Blob) {
  if (blob.size !== file.size || (await fileId(blob)) !== file.id)
    throw Error("File verification failed for " + file.name);
}
export type Materials = Map<string, Blob>;
export async function stage(files: Materials, b: Blob, name: string) {
  const ref = await reference(b, name);
  files.set(ref.id, b);
  return ref;
}
