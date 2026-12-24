// Worker-only calibration. The test uses a synthetic file on an isolated origin.
import { checksum, transfer } from "../../../packages/local-sync/src/opfs/io";

const mib = 1024 * 1024;
const records = Array.from({ length: 500 }, (_, i) => ({
  key: JSON.stringify(["highlights", "id-" + i]),
  value: "x".repeat(400),
  schemaVersion: 1,
  deviceId: "peer",
  serverSeq: i + 1,
  isDeleted: false,
  hlc: { wallTimeMs: 1, counter: i },
}));
const json = JSON.stringify(records);
const encoded = new TextEncoder().encode(json);
const decoder = new TextDecoder();
function sample(fn: () => number) {
  let guard = 0;
  const ms = [];
  for (let round = 0; round < 6; round++) {
    const start = performance.now();
    guard += fn();
    ms.push(performance.now() - start);
  }
  return { guard, ms };
}
async function calibrate() {
  const root = await navigator.storage.getDirectory();
  const name = crypto.randomUUID();
  const file = await root.getFileHandle(name, { create: true });
  const disk = await (
    file as FileSystemFileHandle & {
      createSyncAccessHandle(): Promise<
        import("../../../packages/local-sync/src/opfs/io").Disk & {
          close(): void;
        }
      >;
    }
  ).createSyncAccessHandle();
  const bytes = new Uint8Array(mib);
  try {
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = encoded[i % encoded.length]!;
    for (let i = 0; i < 64; i++) transfer(disk, "write", i * mib, bytes);
    disk.flush();
    const read = (length: number, n: number, stride: number) => {
      const target = new Uint8Array(length);
      return sample(() => {
        let total = 0;
        for (let i = 0; i < n; i++) {
          transfer(
            disk,
            "read",
            ((i * stride) % ((64 * mib) / length)) * length,
            target,
          );
          total += target[0]!;
        }
        return total;
      });
    };
    return {
      sequential64MiB: read(mib, 64, 1),
      random8KiB500: read(8192, 500, 7919),
      random32KiB500: read(32768, 500, 7919),
      crc16MiB: sample(() => {
        let v = 0;
        for (let i = 0; i < 16; i++) v += checksum(bytes);
        return v;
      }),
      parseBytes: encoded.length * 64,
      parse32000: sample(() => {
        let n = 0;
        for (let i = 0; i < 64; i++)
          n += JSON.parse(decoder.decode(encoded)).length;
        return n;
      }),
      flush32: sample(() => {
        for (let i = 0; i < 32; i++) {
          transfer(disk, "write", i * 8192, bytes.subarray(0, 8192));
          disk.flush();
        }
        return 32;
      }),
    };
  } finally {
    disk.close();
    await root.removeEntry(name);
  }
}
self.onmessage = async ({ data }) => {
  if (data === "measure") postMessage(await calibrate());
  else postMessage(data === "copy" ? records : null);
};
