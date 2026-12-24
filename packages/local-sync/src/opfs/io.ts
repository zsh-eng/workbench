/** The subset of FileSystemSyncAccessHandle that the simulator must implement. */
export interface Disk {
  getSize(): number;
  read(bytes: Uint8Array<ArrayBuffer>, options: { at: number }): number;
  write(bytes: Uint8Array<ArrayBuffer>, options: { at: number }): number;
  flush(): void;
  truncate(size: number): void;
}

const crc = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let b = 0; b < 8; b++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
// IEEE CRC32, slicing by eight. Preserve the original on-disk checksum.
function advance(table: Uint32Array) {
  return table.map((n) => (n >>> 8) ^ crc[n & 255]!);
}
const c1 = advance(crc),
  c2 = advance(c1),
  c3 = advance(c2),
  c4 = advance(c3),
  c5 = advance(c4),
  c6 = advance(c5),
  c7 = advance(c6);
export function checksum(bytes: Uint8Array) {
  let sum = -1,
    i = 0;
  const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (; i + 8 <= bytes.length; i += 8) {
    const a = words.getUint32(i, true) ^ sum,
      b = words.getUint32(i + 4, true);
    sum =
      c7[a & 255]! ^
      c6[(a >>> 8) & 255]! ^
      c5[(a >>> 16) & 255]! ^
      c4[a >>> 24]! ^
      c3[b & 255]! ^
      c2[(b >>> 8) & 255]! ^
      c1[(b >>> 16) & 255]! ^
      crc[b >>> 24]!;
  }
  for (; i < bytes.length; i++)
    sum = (sum >>> 8) ^ crc[(sum ^ bytes[i]!) & 255]!;
  return ~sum >>> 0;
}

export function transfer(
  disk: Disk,
  method: "read" | "write",
  at: number,
  bytes: Uint8Array<ArrayBuffer>,
) {
  let offset = 0;
  while (offset < bytes.length) {
    const count = disk[method](bytes.subarray(offset), { at: at + offset });
    if (count <= 0 || count > bytes.length - offset)
      throw new Error("Short file operation");
    offset += count;
  }
}
