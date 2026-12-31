import { z } from "zod/mini";

// A message lives at its creation time. Every edit is an immutable value
// with the IDs of the revisions the author actually saw. No remote clock
// or server sequence can move the message or erase a concurrent version.
const text = (limit: number) =>
  z.string().check(
    z.maxLength(limit),
    z.refine((value) => value.isWellFormed()),
  );
const bounded = (min: number, max: number) => z.int().check(z.gte(min), z.lte(max));
const instant = bounded(0, 253402300799999);
const file = (max: number) =>
  z.strictObject({
    digest: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
    size: bounded(0, max),
    type: text(150).check(z.regex(/^[a-z0-9][a-z0-9+._-]*\/[a-z0-9.+_-]+$/i)),
  });
const MiB = 1024 * 1024;
const photo = z.strictObject({
  file: file(32 * MiB),
  preview: file(4 * MiB),
  name: text(512),
  width: bounded(1, 100000),
  height: bounded(1, 100000),
  takenAt: z.optional(instant),
  modifiedAt: z.optional(instant),
});
const caption = text(32768);
const body = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), text: caption }),
  z.strictObject({
    kind: z.literal("photos"),
    text: caption,
    photos: z.array(photo).check(z.minLength(1), z.maxLength(12)),
  }),
  z.strictObject({
    kind: z.literal("voice"),
    text: caption,
    file: file(64 * MiB),
    duration: bounded(0, 86400000),
    peaks: z.array(bounded(0, 255)).check(z.maxLength(128)),
    transcript: z.optional(text(32768)),
  }),
  z.strictObject({
    kind: z.literal("place"),
    text: caption,
    label: z.optional(text(512)),
    latitude: z.number().check(z.gte(-90), z.lte(90)),
    longitude: z.number().check(z.gte(-180), z.lte(180)),
    accuracy: z.optional(z.number().check(z.gte(0), z.lte(1e8))),
  }),
  z.strictObject({
    kind: z.literal("document"),
    title: text(256),
    text: text(640),
    file: file(8 * MiB),
  }),
]);
// A reply points to the revision the writer saw. Unlike edit parents,
// its target may be absent, even after a complete sync.
export const journalReplySchema = z.strictObject({ message: z.uuid(), revision: z.uuid() });
export type JournalReply = z.infer<typeof journalReplySchema>;
export function sameReply(a?: JournalReply, b?: JournalReply) {
  return a?.message === b?.message && a?.revision === b?.revision;
}
const record = z.strictObject({
  v: z.literal([1, 2]),
  id: z.uuid(),
  message: z.uuid(),
  actor: z.uuid(),
  clock: bounded(1, Number.MAX_SAFE_INTEGER),
  parents: z.array(z.uuid()).check(z.maxLength(64)),
  // Milliseconds since the epoch, plus the original minutes east of UTC.
  createdAt: instant,
  editedAt: instant,
  offset: bounded(-840, 840),
  source: z.optional(
    z.strictObject({
      type: z.literal("telegram"),
      key: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
    }),
  ),
  body,
  reply: z.optional(journalReplySchema),
});
export type JournalEvent = z.infer<typeof record>;
export type JournalBody = JournalEvent["body"];
export type Photo = z.infer<typeof photo>;
export type ObjectRef = Photo["file"];
export type Instant = { at: number; offset: number };
export const now = (): Instant => {
  const date = new Date();
  return { at: date.valueOf(), offset: -date.getTimezoneOffset() };
};

export function references(entry: JournalEvent): ObjectRef[] {
  const b = entry.body;
  switch (b.kind) {
    case "photos":
      return b.photos.flatMap((item) => [item.preview, item.file]);
    case "voice":
    case "document":
      return [b.file];
    default:
      return [];
  }
}
export function parseEvent(value: unknown): JournalEvent {
  const parsed = record.safeParse(value);
  if (!parsed.success) throw Error("Invalid journal revision.");
  const e = parsed.data,
    b = e.body;
  const root = e.clock === 1;
  if (
    e.v !== (e.reply ? 2 : 1) ||
    (e.reply &&
      (e.reply.message === e.message ||
        e.reply.revision === e.message ||
        e.reply.message === e.id ||
        e.reply.revision === e.id)) ||
    root !== (e.parents.length === 0) ||
    root !== (e.id === e.message) ||
    new Set(e.parents).size !== e.parents.length ||
    e.parents.includes(e.id) ||
    (b.kind === "text" && !b.text.trim()) ||
    (b.kind === "document" && (!b.title.trim() || b.file.type !== "text/markdown")) ||
    (b.kind === "photos" &&
      b.photos.some(
        (p) =>
          !/^image\/(?:jpeg|png|webp|avif)$/.test(p.preview.type) ||
          !p.preview.size ||
          !p.file.size,
      )) ||
    (b.kind === "voice" && (!b.file.type.startsWith("audio/") || !b.file.size)) ||
    new TextEncoder().encode(JSON.stringify(e)).byteLength > 256 * 1024
  )
    throw Error("Invalid journal revision.");
  return e;
}
export function validateParents(e: JournalEvent, parents: readonly JournalEvent[]) {
  const seen = new Set(e.parents);
  let clock = 0;
  for (const parent of parents) {
    if (
      !seen.delete(parent.id) ||
      parent.message !== e.message ||
      parent.createdAt !== e.createdAt ||
      parent.offset !== e.offset ||
      parent.source?.key !== e.source?.key ||
      !sameReply(parent.reply, e.reply)
    )
      throw Error("Journal revision has incompatible parents.");
    clock = Math.max(clock, parent.clock);
  }
  if (seen.size || e.clock !== clock + 1) throw Error("Journal revision is missing a parent.");
}

export function createEvent(
  body: JournalBody,
  actor: string,
  parents: readonly JournalEvent[] = [],
  when = now(),
  id: string = crypto.randomUUID(),
  reply?: JournalReply,
) {
  const first = parents[0];
  const target = reply ?? first?.reply;
  const e = parseEvent({
    v: target ? 2 : 1,
    id,
    actor,
    message: first?.message ?? id,
    parents: parents.map((p) => p.id).sort(),
    clock: Math.max(0, ...parents.map((p) => p.clock)) + 1,
    createdAt: first?.createdAt ?? when.at,
    editedAt: when.at,
    offset: first?.offset ?? when.offset,
    body,
    ...(target ? { reply: target } : {}),
    ...(first?.source ? { source: first.source } : {}),
  });
  validateParents(e, parents);
  return e;
}

// Lamport rank makes a child win even when an offline device has a
// slow clock. Equal ranks have a total order independent of arrival.
export function compareRevisions(a: JournalEvent, b: JournalEvent) {
  return a.clock - b.clock || a.editedAt - b.editedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
export function compareMessages(a: JournalEvent, b: JournalEvent) {
  return a.createdAt - b.createdAt || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);
}
export function localDay(e: Pick<JournalEvent, "createdAt" | "offset">) {
  return new Date(e.createdAt + e.offset * 60000).toISOString().split("T")[0];
}
