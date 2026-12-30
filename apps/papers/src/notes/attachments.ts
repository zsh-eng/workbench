import type { Edition, FileRef } from "../model";

// A new image belongs only to this editor and its private draft until
// the transaction that saves the referencing note has succeeded.
export type DraftImage = { id: string; name: string; blob: Blob };
export const raster = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export function attachmentPictures(editions: Edition[], paperId: string) {
  const list = new Map<string, FileRef>();
  for (const e of editions) {
    if (e.paperId !== paperId || !e.attachment || !raster.includes(e.attachment.type)) continue;
    list.set(e.origin?.app === "Zotero" ? e.origin.key : e.id, e.attachment);
  }
  return list;
}
