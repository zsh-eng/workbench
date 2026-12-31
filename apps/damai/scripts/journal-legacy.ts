import { createHmac } from "node:crypto";
import { z } from "zod/mini";
import type { JournalBody } from "../src/journal/model";

// Private staging values, never a valid write request. No raw chat IDs,
// Telegram tokens, sender metadata or filesystem paths leave this adapter.
export type LegacyRow = {
  id: string;
  chat: string;
  message: number | null;
  seq: number;
  received: string;
  raw: string;
  ignored: number;
  revision: number;
};
export type LegacyAsset = {
  capture: string;
  file: string;
  transcript: string | null;
  duration: number | null;
  recorded: number;
};
type Caption = { text: string; links: string[] };
type FileHint = { key: string; recorded: boolean };
type Body =
  | (Caption & Extract<JournalBody, { kind: "text" | "place" }>)
  | (Caption & { kind: "voice"; file: FileHint; duration?: number; transcript?: string })
  | { kind: "photos"; photos: (Caption & FileHint)[] };
type Revision = { key: string; at: number; body: Body };
export type LegacyMessage = {
  source: { type: "telegram"; key: string };
  createdAt: number;
  offset: number;
  revisions: Revision[];
};

const positive = z.int().check(z.positive());
const seconds = z.int().check(z.gte(0), z.lte(253402300799));
const text = z.string().check(
  z.maxLength(32768),
  z.refine((s) => s.isWellFormed()),
);
const entities = z.optional(z.array(z.object({ type: z.string(), url: z.optional(text) })));
const location = z.object({
  latitude: z.number().check(z.gte(-90), z.lte(90)),
  longitude: z.number().check(z.gte(-180), z.lte(180)),
  horizontal_accuracy: z.optional(z.number().check(z.gte(0), z.lte(1e8))),
});
const media = z.object({
  file_unique_id: z.string().check(z.minLength(1)),
  mime_type: z.optional(z.string()),
  duration: z.optional(z.int().check(z.gte(0), z.lte(86400))),
});
const message = z.object({
  message_id: positive,
  chat: z.object({ id: z.int() }),
  date: seconds,
  edit_date: z.optional(seconds),
  media_group_id: z.optional(z.string().check(z.minLength(1))),
  text: z.optional(text),
  caption: z.optional(text),
  entities,
  caption_entities: entities,
  photo: z.optional(
    z.array(z.extend(media, { width: positive, height: positive })).check(z.minLength(1)),
  ),
  document: z.optional(media),
  audio: z.optional(media),
  voice: z.optional(media),
  location: z.optional(location),
  venue: z.optional(z.object({ location, title: text, address: text })),
});
type Entry = { id: string; seq: number; msg: z.infer<typeof message> };
type Member = { root?: Entry; edits: Entry[]; count: number; issue?: Issue };
type Issue =
  | "invalid"
  | "orphanEdits"
  | "duplicateRoots"
  | "unsupported"
  | "incompatibleAlbum"
  | "conflictingTranscripts";

function group<T>(map: Map<string, T[]>, key: string, value: T) {
  const items = map.get(key);
  if (items) items.push(value);
  else map.set(key, [value]);
}

// A future importer must persist its own random namespace key and remember
// accepted upstream revisions. Never overwrite a Damai edit on a later pass.
// Order is oldest first, including Telegram's update-order tie break.
// Telegram has no timezone. Use the original exporter's Singapore default
// unless the caller can supply the configured offset at each instant.
export function planLegacy(
  rows: Iterable<LegacyRow>,
  assets: Iterable<LegacyAsset>,
  secret: Uint8Array,
  offsetAt = (_at: number) => 480,
) {
  if (secret.byteLength !== 32) throw Error("A private import namespace is required.");
  const key = (...parts: (string | number)[]) =>
    createHmac("sha256", secret)
      .update(JSON.stringify(["telegram", ...parts]))
      .digest("hex");
  const report = {
    mode: "dry-run",
    scope: "production-journal",
    mediaBytesChecked: false,
    captures: 0,
    ignored: 0,
    plannedCaptures: 0,
    heldCaptures: 0,
    messages: 0,
    edits: 0,
    albums: 0,
    kinds: { text: 0, place: 0, voice: 0, photos: 0 },
    held: {
      invalid: 0,
      orphanEdits: 0,
      duplicateRoots: 0,
      unsupported: 0,
      incompatibleAlbum: 0,
      conflictingTranscripts: 0,
    },
    gaps: {
      missingMedia: 0,
      unverifiedMedia: 0,
      missingTranscripts: 0,
      missingDurations: 0,
      multipleCaptions: 0,
      richText: 0,
    },
  };
  function hold(issue: Issue, count: number) {
    report.heldCaptures += count;
    report.held[issue] += count;
  }
  const files = new Map<string, LegacyAsset[]>();
  for (const asset of assets) group(files, key("file", asset.capture, asset.file), asset);
  const members = new Map<string, Member>();
  // A damaged or intentionally omitted slot must not leave what looks
  // like a complete album. Track the original group before parsing fields.
  const incomplete = new Set<string>();
  for (const row of rows) {
    report.captures++;
    if (!row.message || !row.chat || !Number.isSafeInteger(row.seq)) {
      hold("invalid", 1);
      continue;
    }
    const id = key("message", row.chat, row.message);
    const member: Member = members.get(id) ?? { edits: [], count: 0 };
    member.count++;
    members.set(id, member);
    let sourceAlbum: string | undefined;
    try {
      const update = JSON.parse(row.raw);
      const original = update.message ?? update.channel_post;
      if (typeof original?.media_group_id === "string")
        sourceAlbum = key("album", row.chat, original.media_group_id);
      const edit = update.edited_message ?? update.edited_channel_post;
      if (row.ignored && !row.revision && !edit) {
        if (sourceAlbum) incomplete.add(sourceAlbum);
        report.ignored++;
        member.count--;
        continue;
      }
      const msg = message.parse(edit ?? original);
      if (
        !!original === !!edit ||
        update.update_id !== row.seq ||
        msg.message_id !== row.message ||
        String(msg.chat.id) !== row.chat ||
        Date.parse(row.received) !== msg.date * 1000 ||
        !!edit !== !!row.revision ||
        (!!edit && (msg.edit_date === undefined || msg.edit_date < msg.date))
      ) {
        if (sourceAlbum) incomplete.add(sourceAlbum);
        member.issue = "invalid";
        continue;
      }
      const entry = { id: row.id, seq: row.seq, msg };
      if (edit) member.edits.push(entry);
      else if (member.root) {
        if (sourceAlbum) incomplete.add(sourceAlbum);
        member.issue = "duplicateRoots";
      } else member.root = entry;
    } catch {
      if (sourceAlbum) incomplete.add(sourceAlbum);
      member.issue = "invalid";
    }
  }

  type Slot = Member & { root: Entry };
  const albums = new Map<string, Slot[]>();
  for (const [id, member] of members) {
    if (!member.count) continue;
    const { root } = member;
    if (!root) {
      hold(member.issue ?? "orphanEdits", member.count);
      continue;
    }
    const album = root.msg.media_group_id;
    group(albums, album ? key("album", String(root.msg.chat.id), album) : id, { ...member, root });
  }

  function content(root: Entry, msg: Entry["msg"]): Body | Issue {
    const entities = [...(msg.entities ?? []), ...(msg.caption_entities ?? [])];
    const caption = {
      text: msg.text ?? msg.caption ?? "",
      links: entities.flatMap((e) => (e.type === "text_link" && e.url ? [e.url] : [])),
    };
    const place = msg.venue?.location ?? msg.location;
    if (place) {
      const label = msg.venue ? [msg.venue.title, msg.venue.address].join("\n") : undefined;
      if (label && label.length > 512) return "unsupported";
      return {
        kind: "place",
        ...caption,
        label,
        latitude: place.latitude,
        longitude: place.longitude,
        accuracy: place.horizontal_accuracy,
      };
    }
    const photo =
      msg.photo?.reduce((a, b) => (a.width * a.height >= b.width * b.height ? a : b)) ??
      (msg.document?.mime_type?.startsWith("image/") ? msg.document : undefined);
    const file =
      photo ??
      msg.voice ??
      msg.audio ??
      (msg.document?.mime_type?.startsWith("audio/") ? msg.document : undefined);
    if (!file) return msg.text?.trim() ? { kind: "text", ...caption } : "unsupported";
    const id = key("file", root.id, file.file_unique_id);
    const matches = files.get(id) ?? [];
    const hint = { key: id, recorded: matches.some((a) => a.recorded === 1) };
    if (photo) return { kind: "photos", photos: [{ ...caption, ...hint }] };
    const transcripts = new Set(
      matches.flatMap((a) => (a.transcript?.trim() ? [a.transcript] : [])),
    );
    if (transcripts.size > 1) return "conflictingTranscripts";
    const transcript = [...transcripts][0];
    const durations = new Set(matches.flatMap((a) => (a.duration == null ? [] : [a.duration])));
    if (file.duration == null && durations.size > 1) return "invalid";
    const duration = file.duration ?? [...durations][0];
    if (
      (transcript && (transcript.length > 32768 || !transcript.isWellFormed())) ||
      (duration != null && (!Number.isInteger(duration) || duration < 0 || duration > 86400))
    )
      return "invalid";
    return {
      kind: "voice",
      ...caption,
      file: hint,
      transcript,
      duration: duration == null ? undefined : duration * 1000,
    };
  }

  function assemble(source: string, slots: Slot[]): Revision[] | Issue {
    const album = !!slots[0].root.msg.media_group_id;
    if (album && (slots.length < 2 || slots.length > 12 || incomplete.has(source)))
      return "incompatibleAlbum";
    const parts: Body[] = [];
    const edits = slots.flatMap(({ edits }, index) => edits.map((edit) => ({ index, edit })));
    edits.sort((a, b) => a.edit.msg.edit_date! - b.edit.msg.edit_date! || a.edit.seq - b.edit.seq);
    for (const slot of slots) {
      if (slot.issue) return slot.issue;
      const body = content(slot.root, slot.root.msg);
      if (typeof body === "string") return body;
      parts.push(body);
    }
    const revisions: Revision[] = [];
    // Each member edit revises one slot. Earlier versions keep their own
    // ordered photos and individual captions, including across midnight.
    function append(at: number, id: string) {
      const body: Body = album
        ? { kind: "photos", photos: parts.flatMap((b) => (b.kind === "photos" ? b.photos : [])) }
        : parts[0];
      if (album && body.kind === "photos" && body.photos.length !== slots.length) return false;
      revisions.push({ key: id, at: at * 1000, body });
      return true;
    }
    if (!append(slots[0].root.msg.date, key("root", source))) return "incompatibleAlbum";
    for (const { index, edit } of edits) {
      const { root } = slots[index];
      if (
        edit.msg.date !== root.msg.date ||
        (edit.msg.media_group_id && edit.msg.media_group_id !== root.msg.media_group_id)
      )
        return "invalid";
      const part = content(root, edit.msg);
      if (typeof part === "string") return part;
      parts[index] = part;
      if (!append(edit.msg.edit_date!, key("edit", source, edit.seq))) return "incompatibleAlbum";
    }
    return revisions;
  }

  const plans: { message: LegacyMessage; seq: number }[] = [];
  const seen = new Set<string>();
  for (const [source, slots] of albums) {
    slots.sort((a, b) => a.root.msg.message_id - b.root.msg.message_id);
    const count = slots.reduce((n, s) => n + s.count, 0);
    const revisions = assemble(source, slots);
    if (typeof revisions === "string") {
      hold(revisions, count);
      continue;
    }
    const first = slots[0].root;
    plans.push({
      seq: first.seq,
      message: {
        source: { type: "telegram", key: source },
        createdAt: revisions[0].at,
        offset: offsetAt(revisions[0].at),
        revisions,
      },
    });
    report.plannedCaptures += count;
    report.messages++;
    report.edits += revisions.length - 1;
    report.kinds[revisions[0].body.kind]++;
    if (first.msg.media_group_id) report.albums++;
    for (const { root, edits } of slots)
      for (const { msg } of [root, ...edits])
        if (msg.entities?.length || msg.caption_entities?.length) report.gaps.richText++;
    for (const { body } of revisions) {
      if (body.kind === "photos" && body.photos.filter((p) => p.text.trim()).length > 1)
        report.gaps.multipleCaptions++;
      const hints = body.kind === "photos" ? body.photos : body.kind === "voice" ? [body.file] : [];
      for (const hint of hints) {
        if (seen.has(hint.key)) continue;
        seen.add(hint.key);
        if (hint.recorded) report.gaps.unverifiedMedia++;
        else report.gaps.missingMedia++;
        if (body.kind === "voice") {
          if (!body.transcript) report.gaps.missingTranscripts++;
          if (body.duration === undefined) report.gaps.missingDurations++;
        }
      }
    }
  }
  plans.sort((a, b) => a.message.createdAt - b.message.createdAt || a.seq - b.seq);
  return { report, messages: plans.map((p) => p.message) };
}
