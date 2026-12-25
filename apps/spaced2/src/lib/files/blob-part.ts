/** Preserve byte offsets in batch and ZIP views. A Blob accepts a view
 * backed by an ArrayBuffer. Copy only if its backing store is shared. */
export function blobPart(bytes: Uint8Array) {
  return bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes.slice();
}
