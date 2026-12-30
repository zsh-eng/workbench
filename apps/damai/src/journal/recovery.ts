import { pickOriginal, preparePhoto } from "./capture";
import { inspectUnsent, resumeDraft, type DraftWriter, type UnavailableMedia } from "./drafts";
import { DraftChanged, pack, type Packed } from "./store";

export function missingItem({ body, damage }: UnavailableMedia) {
  if (body.kind === "voice")
    return { index: 0, label: "Voice message", reference: body.file, previewOnly: false };
  const index = Math.floor(damage[0].index / 2);
  const photo = body.photos[index];
  return {
    index,
    label: photo.name || "Photo " + (index + 1),
    reference: photo.file,
    previewOnly: damage[0].index % 2 === 1,
  };
}

export type RepairAction = "retry" | "restore" | "remove";
export async function recoverAttachment(writer: DraftWriter, action: RepairAction) {
  const unavailable = writer.unavailable;
  if (!unavailable) return;
  const { body, damage } = unavailable;
  const { index, reference, previewOnly } = missingItem(unavailable);
  if (action === "restore" || (action === "retry" && previewOnly && !writer.needsRecheck)) {
    const file = previewOnly
      ? await writer.db.draftPhoto((await writer.flush())!, index)
      : await pickOriginal(body.kind === "voice");
    if (!file) return;
    const original = await pack(file, reference.type);
    if (original.ref.size !== reference.size || original.ref.digest !== reference.digest)
      throw Error("Choose the same original file. Your draft hasn’t changed.");
    const files: Packed[] = previewOnly ? [] : [{ ref: reference, blob: file }];
    let next = body;
    // A thumbnail can be recreated only from a verified identical original.
    // Its encoder can differ on another device. Leave the EXIF, note and
    // every healthy sibling untouched.
    if (body.kind === "photos" && damage.some((item) => item.index === 2 * index + 1)) {
      const { thumbnail } = await preparePhoto({ file });
      const preview = await pack(thumbnail);
      files.push(preview);
      next = {
        ...body,
        photos: body.photos.map((p, i) => (i === index ? { ...p, preview: preview.ref } : p)),
      };
    }
    await writer.repair(next, files);
  } else if (action === "remove") {
    const next =
      body.kind === "photos" && body.photos.length > 1
        ? { ...body, photos: body.photos.filter((_, i) => i !== index) }
        : undefined;
    await writer.repair(next);
  }
  const saved = await writer.flush();
  const remaining = await inspectUnsent(writer.db, saved);
  if (remaining) return remaining;
  const next = await resumeDraft(writer.db, writer.id);
  if (next.current?.token !== saved?.token)
    throw new DraftChanged("This draft changed in another window. Reopen Journal to see it.");
  return next;
}
