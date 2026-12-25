import { unzipSync } from "fflate";

self.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
  try {
    const files = unzipSync(data);
    self.postMessage(files, { transfer: Object.values(files).map((file) => file.buffer) });
  } catch {
    // Keep an invalid ZIP on the normal damaged-book path.
    self.postMessage(null);
  }
};
