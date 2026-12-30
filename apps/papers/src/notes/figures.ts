import type { Library } from "../library";
import type { Mark, FileRef, Anchor } from "../model";

import { attachmentPictures, raster, type DraftImage } from "./attachments";
export type Media = { library: Library; paperId: string; drafts?: Map<string, DraftImage> };

// Store a reference to the immutable PDF and its rectangle, never raster
// bytes or a local object URL. Removing the highlight leaves the note intact.
export function figureReference(mark: Mark, file: FileRef) {
  const anchor = mark.anchors[0];
  const rect = anchor?.rects[0];
  if (mark.kind !== "area" || !rect) return;
  return [
    "papers-clip",
    file.id.slice(6),
    anchor.page,
    rect.map((n) => Number(n.toFixed(4))).join(","),
  ].join(":");
}

function resolve(key: string, library: Library) {
  const parts =
    /^papers-clip:([a-f0-9]{16}):([1-9]\d{0,5}):(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec(
      key,
    );
  if (!parts) return;
  const [, id, page, x, y, r, b] = parts;
  const anchor: Anchor = {
    page: Number(page),
    rects: [[Number(x), Number(y), Number(r), Number(b)]],
  };
  const box = anchor.rects[0];
  if (
    !box.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6) ||
    box[0] === box[2] ||
    box[1] === box[3]
  )
    return;
  const file = library.snapshot().editions.find((e) => e.pdf?.id === "xxh64:" + id)?.pdf;
  return file ? { file, anchor } : undefined;
}

// Resolve only known local images and PDF regions. Wait for their bytes
// to arrive and skip off-screen crops in a long notebook.
function read(
  key: string,
  { library, paperId, drafts }: Media,
  signal: AbortSignal,
): Promise<Blob> | undefined {
  const { available, editions } = library.snapshot();
  if (key.startsWith("papers-image:")) {
    const id = key.slice("papers-image:".length);
    const local = drafts?.get(id);
    if (local) return Promise.resolve(local.blob);
    // A saved native image carries a library-unique ID. Zotero keys are
    // scoped to their source, so look those up only on the current paper.
    const file =
      attachmentPictures(editions, paperId).get(id) ??
      (/^image-[a-f0-9-]{36}$/.test(id)
        ? editions.find((e) => e.id === id && !e.origin)?.attachment
        : undefined);
    if (file && !raster.includes(file.type)) return;
    return file && available.has(file.id) ? library.file(file) : undefined;
  }
  const selection = resolve(key, library);
  if (!selection || !available.has(selection.file.id)) return;
  return import("../reader/clips").then(({ crop }) =>
    crop(library, selection.file, selection.anchor, signal),
  );
}
export function showFigures(root: HTMLElement, media: Media, measure?: () => void) {
  const { library } = media;
  const images = root.querySelectorAll<HTMLImageElement>(
    'img[data-figure^="papers-clip:"], img[data-figure^="papers-image:"]',
  );
  if (!images.length) return;
  const controller = new AbortController();
  const { signal } = controller;
  const urls: string[] = [];
  const pending = new Set<HTMLImageElement>();
  let unsubscribe: (() => void) | undefined;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) pending.add(entry.target as HTMLImageElement);
        else pending.delete(entry.target as HTMLImageElement);
      }
      render();
    },
    { rootMargin: "180px" },
  );
  function render() {
    if (signal.aborted) return;
    for (const image of pending) {
      const result = read(image.dataset.figure!, media, signal);
      if (!result) continue;
      pending.delete(image);
      observer.unobserve(image);
      void result
        .then((blob) => {
          if (signal.aborted) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          if (measure) image.onload = measure;
          image.src = url;
        })
        .catch(() => {
          /* The alt text and source link remain usable. */
        });
    }
    if (pending.size) unsubscribe ??= library.subscribe(render);
    else {
      unsubscribe?.();
      unsubscribe = undefined;
    }
  }
  for (const img of images) observer.observe(img);
  return () => {
    controller.abort();
    observer.disconnect();
    unsubscribe?.();
    for (const url of urls) URL.revokeObjectURL(url);
  };
}
