import type { Library } from "../library";
import type { Anchor, FileRef } from "../model";
import { screenBox } from "./geometry";
import { openPDF } from "./pdf";

type Target = Anchor | { page: number; region: ReturnType<typeof screenBox> };

// Local derivatives only. Serialize visible work, reuse one document, then
// retire its worker. Neither cropped pixels nor paths are stored in sync.
class Crops {
  private active?: { id: string; task: ReturnType<typeof openPDF> };
  private idle?: number;
  private queue = Promise.resolve();
  private cache = new Map<string, Blob>();
  private bytes = 0;

  async close() {
    const current = this.active;
    this.active = undefined;
    await current?.task.destroy();
  }
  async render(library: Library, file: FileRef, anchor: Target, signal: AbortSignal) {
    signal.throwIfAborted();
    const region = "region" in anchor ? anchor.region : undefined;
    const key = [
      file.id,
      anchor.page,
      ...("region" in anchor
        ? ["figure", anchor.region.x, anchor.region.y, anchor.region.width, anchor.region.height]
        : anchor.rects[0]),
    ].join(":");
    const hit = this.cache.get(key);
    if (hit) return hit;
    clearTimeout(this.idle);
    try {
      if (this.active?.id !== file.id) {
        await this.close();
        const data = await (await library.file(file)).arrayBuffer();
        signal.throwIfAborted();
        this.active = { id: file.id, task: openPDF(new Uint8Array(data)) };
      }
      const doc = await this.active.task.promise;
      const page = await doc.getPage(anchor.page);
      signal.throwIfAborted();
      const view = page.getViewport({ scale: 1 });
      const r = "region" in anchor ? anchor.region : screenBox(view, anchor.rects[0]);
      const w = r.width * view.width;
      const h = r.height * view.height;
      if (!(w > 0 && h > 0)) throw Error("Empty area");
      const scale = region ? Math.min(6, 2160 / w, 1920 / h) : Math.min(3, 840 / w, 640 / h);
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(w * scale);
      canvas.height = Math.ceil(h * scale);
      const viewport = page.getViewport({ scale });
      const task = page.render({
        canvas,
        viewport,
        transform: [1, 0, 0, 1, -r.x * viewport.width, -r.y * viewport.height],
      });
      const stop = () => task.cancel();
      signal.addEventListener("abort", stop, { once: true });
      try {
        await task.promise;
        const image = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png"),
        );
        if (!image) throw Error("Area unavailable");
        this.cache.set(key, image);
        this.bytes += image.size;
        for (const [old, value] of this.cache) {
          if (this.bytes <= 12_000_000 && this.cache.size <= 80) break;
          this.cache.delete(old);
          this.bytes -= value.size;
        }
        return image;
      } finally {
        signal.removeEventListener("abort", stop);
        canvas.width = 0;
        page.cleanup();
      }
    } finally {
      this.idle = window.setTimeout(() => void this.close().catch(() => {}), 8000);
    }
  }
  request(library: Library, file: FileRef, anchor: Target, signal: AbortSignal) {
    const job = this.queue.then(() => this.render(library, file, anchor, signal));
    this.queue = job.then(
      () => {},
      () => {},
    );
    return job;
  }
}
const pools = new WeakMap<Library, Crops>();
export function crop(library: Library, file: FileRef, anchor: Target, signal: AbortSignal) {
  const pool = pools.get(library) ?? new Crops();
  pools.set(library, pool);
  return pool.request(library, file, anchor, signal);
}
