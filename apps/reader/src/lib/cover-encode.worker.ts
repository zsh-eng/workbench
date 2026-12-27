import encode from "@jsquash/webp/encode.js";

// A failed module or WASM initialization stays rejected in its JS realm.
// A fresh worker retries on the next attempt, even in the same open tab.
self.onmessage = async ({ data }: MessageEvent<{ image: ImageData; quality: number }>) => {
  try {
    const bytes = await encode(data.image, { quality: data.quality, method: 6 });
    self.postMessage(bytes, { transfer: [bytes] });
  } catch {
    self.postMessage(null);
  }
};
