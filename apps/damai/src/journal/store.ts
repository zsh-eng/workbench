import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { sha } from "../vault/records";
import type { BackupInfo, BackupOptions } from "./archive";
import {
  compareRevisions,
  createEvent,
  journalReplySchema,
  now,
  parseEvent,
  references,
  sameReply,
  validateParents,
  type JournalBody,
  type JournalEvent,
  type JournalReply,
  type ObjectRef,
  type Instant,
} from "./model";

// Heads are a projection. The immutable event set is the source of truth.
// A subscription only transports IDs, never private text or attachments.
export type Head = { event: JournalEvent; count: number; tips: string[] };
export type Order = [number, string];
// The receipt can be ahead of the last fetched page after a local upload.
export type Cursor = { hub: string; after?: number; before?: number; history?: string };
export const sameCursor = (a: Cursor, b: Cursor) =>
  a.hub === b.hub && a.after === b.after && a.before === b.before && a.history === b.history;
export const historyError = () =>
  Error(
    "Journal history cannot be verified. Sync stopped. Keep this device’s copy and recover the matching hub history.",
  );
export type Notice = { messages: string[]; objects: string[]; local: boolean };
export type Packed = { ref: ObjectRef; blob: Blob };
export type Staged = { body: Exclude<JournalBody, { kind: "text" | "document" }>; files: Packed[] };
export type DraftDamage = {
  index: number;
  ref: ObjectRef;
  reason: "missing" | "size" | "unreadable" | "digest";
};
export type Draft = {
  attachment?: Staged["body"];
  reply?: JournalReply;
  id: string;
  token: string;
  updatedAt: number;
  text: string;
  title?: string;
  base?: string;
  parents?: string[];
};
export type LoadOptions = {
  edge?: Order;
  newer?: boolean;
  limit?: number;
  kind?: JournalBody["kind"];
};
type Need = { ref: ObjectRef; priority: number; repair?: string };
interface Schema extends DBSchema {
  events: { key: string; value: JournalEvent; indexes: { message: string; parent: string } };
  heads: { key: string; value: Head; indexes: { time: Order; kind: [string, number, string] } };
  files: { key: string; value: Blob | ArrayBuffer };
  sizes: { key: string; value: number };
  missing: { key: string; value: Need; indexes: { priority: number } };
  outbox: { key: Order; value: string };
  drafts: { key: string; value: Draft };
  state: { key: string; value: Cursor | string | { awaitingPairing: true } };
}
type DB = IDBPDatabase<Schema>;
const writing = (db: DB) =>
  db.transaction(
    ["events", "heads", "files", "outbox", "sizes", "drafts", "state", "missing"],
    "readwrite",
  );
type Write = ReturnType<typeof writing>;
export const order = (head: Head): Order => [head.event.createdAt, head.event.message];
// Some WebKit profiles can open IndexedDB while their Blob loader is
// unavailable offline. A Markdown document is already UTF-8. Give hashing,
// persistence, search and the editor those bytes without a Blob readback.
const encoded = new WeakMap<Blob, ArrayBuffer>();
export async function packMarkdown(text: string) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > 8 * 1024 * 1024) throw Error("A journal document can be up to 8 MB.");
  const data = new Blob([bytes], { type: "text/markdown" });
  encoded.set(data, bytes.buffer);
  return pack(data);
}
const hashes = new WeakMap<Blob, Promise<string>>();
function hash(blob: Blob) {
  const old = hashes.get(blob);
  if (old) return old;
  const bytes = encoded.get(blob);
  const digest = (bytes ? sha(bytes) : blob.arrayBuffer().then(sha)).catch((error) => {
    // The same Blob can be readable again on a later explicit Send.
    hashes.delete(blob);
    throw error;
  });
  hashes.set(blob, digest);
  return digest;
}
export async function pack(blob: Blob, type = blob.type): Promise<Packed> {
  if (blob.size > 64 * 1024 * 1024) throw Error("Choose a file smaller than 64 MB.");
  const digest = await hash(blob);
  return {
    ref: {
      digest,
      type: type.split(";")[0].trim().toLowerCase() || "application/octet-stream",
      size: blob.size,
    },
    blob,
  };
}

function readCursor(state?: Schema["state"]["value"]) {
  if (typeof state === "string") throw historyError();
  if (state && "awaitingPairing" in state) return undefined;
  return state;
}
const complete = (cursor: Cursor) => cursor.after !== undefined && cursor.before === undefined;

// A newest-first backfill may stop between an edit and its parents. Seal
// that gap before advancing the last page. Use keys only, never media or
// message bodies, and check each distinct parent once.
async function verifyParents(tx: Write, cursor: Cursor) {
  const events = tx.objectStore("events");
  let parent = await events.index("parent").openKeyCursor(null, "nextunique");
  if (parent) {
    const ids = new Set(await events.getAllKeys());
    while (parent) {
      if (!ids.has(parent.key)) throw historyError();
      parent = await parent.continue();
    }
  }
  await tx.objectStore("state").put(cursor, "verifiedParents");
}
async function append(tx: Write, e: JournalEvent, local: boolean, requireParents = local) {
  const events = tx.objectStore("events"),
    heads = tx.objectStore("heads");
  const known = await events.get(e.id);
  if (known) {
    if (JSON.stringify(known) !== JSON.stringify(e))
      throw Error("A journal revision changed after it was saved.");
    return false;
  }
  const parents = await Promise.all(e.parents.map((key) => events.get(key)));
  const existing = parents.filter((p) => p !== undefined);
  // Historical pages can arrive in reverse. Check both sides of every
  // edge as soon as they meet. A local commit must have every parent.
  if (local || existing.length === parents.length) validateParents(e, existing);
  else if (requireParents) throw historyError();
  else for (const p of existing) checkLink(p, e);
  const children = await events.index("parent").getAll(e.id);
  for (const child of children) {
    checkLink(e, child);
    const row = await Promise.all(
      child.parents.map((key) => (key === e.id ? Promise.resolve(e) : events.get(key))),
    );
    const here = row.filter((p) => p !== undefined);
    if (here.length === row.length) validateParents(child, here);
  }
  const last = await heads.get(e.message);
  if (last && !sameReply(last.event.reply, e.reply))
    throw Error("The original journal reply cannot change.");
  if (
    last &&
    (last.event.createdAt !== e.createdAt ||
      last.event.offset !== e.offset ||
      last.event.source?.key !== e.source?.key)
  )
    throw Error("The original journal date cannot change.");
  const tips = last?.tips.filter((key) => !e.parents.includes(key)) ?? [];
  if (!children.length) tips.push(e.id);
  const event = last && compareRevisions(last.event, e) > 0 ? last.event : e;
  await events.add(e);
  await heads.put({ event, count: (last?.count ?? 0) + 1, tips: tips.sort() }, e.message);
  if (local) await tx.objectStore("outbox").add(e.id, [e.clock, e.id]);
  const files = tx.objectStore("files"),
    missing = tx.objectStore("missing");
  for (const ref of references(e)) {
    const sizes = tx.objectStore("sizes");
    const length = await sizes.get(ref.digest);
    if (length !== undefined && length !== ref.size) throw Error("Inconsistent attachment size.");
    if (length === undefined) await sizes.add(ref.size, ref.digest);
    if (await files.getKey(ref.digest)) continue;
    if (local) throw Error("Wait for this attachment to finish downloading.");
    const priority =
      e.body.kind === "document" ||
      (e.body.kind === "photos" && e.body.photos.some((p) => p.preview.digest === ref.digest))
        ? 0
        : 1;
    const need = await missing.get(ref.digest);

    if (!need || priority < need.priority) await missing.put({ ref, priority }, ref.digest);
  }
  return true;
}
function checkLink(a: JournalEvent, b: JournalEvent) {
  if (a.message !== b.message || a.clock >= b.clock || !sameReply(a.reply, b.reply))
    throw Error("Invalid journal revision order.");
}
async function write<T>(db: DB, fn: (tx: Write) => Promise<T>) {
  const tx = writing(db);
  try {
    const result = await fn(tx);
    await tx.done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* already aborted */
    }
    await tx.done.catch(() => {});
    throw error;
  }
}
// Recheck inside the final transaction. A send, saved draft or pairing in
// another tab between the file picker and confirmation always wins.
async function requireEmpty(tx: Write) {
  for (const name of tx.objectStoreNames) {
    if (await tx.objectStore(name).count())
      throw Error(
        "Restore needs an empty Journal that has never been paired. Your entries and drafts are unchanged.",
      );
  }
}

// Unsent media uses a separate key namespace. Neither the outbox nor
// the content-addressed object API can discover it. Replacing, discarding
// or sending a draft removes only the tokens and bytes that writer saw.
function draftRefs(draft?: Draft): ObjectRef[] {
  const body = draft?.attachment;
  if (body?.kind === "photos") return body.photos.flatMap((p) => [p.file, p.preview]);
  return body?.kind === "voice" ? [body.file] : [];
}
const localKey = (id: string, ref: ObjectRef) => "draft:" + id + ":" + ref.digest;
async function dropDraft(tx: Write, expected: Draft) {
  const drafts = tx.objectStore("drafts");
  const saved = await drafts.get(expected.id);
  if (!saved || saved.token !== expected.token) return false;
  for (const ref of draftRefs(saved)) await tx.objectStore("files").delete(localKey(saved.id, ref));
  await drafts.delete(saved.id);
  return true;
}
function asBlob(stored: Blob | ArrayBuffer, ref: ObjectRef) {
  const blob =
    stored instanceof ArrayBuffer
      ? new Blob([stored], { type: ref.type })
      : stored.slice(0, stored.size, ref.type);
  if (blob.size !== ref.size) throw Error("Incomplete journal attachment.");
  return blob;
}
export class InvalidAttachment extends Error {}
export class DraftChanged extends Error {}
export class Journal {
  private listeners = new Set<(note: Notice) => void>();
  private channel?: BroadcastChannel;
  private blobs?: Promise<boolean>;
  readonly actor = crypto.randomUUID();
  private constructor(private db: DB) {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(db.name);
      this.channel = channel;
      channel.onmessage = ({ data }) => {
        if (data && Array.isArray(data.messages) && Array.isArray(data.objects))
          this.emit({ ...data, local: false }, false);
      };
    }
  }
  static async open(name = "damai.personal.journal.1") {
    // A version change closes v1 connections and stops stale clients from
    // reopening the database and dropping replies on edits or draft saves.
    const db = await openDB<Schema>(name, 2, {
      upgrade(db, oldVersion) {
        if (oldVersion !== 0) return;
        const events = db.createObjectStore("events", { keyPath: "id" });
        events.createIndex("message", "message");
        events.createIndex("parent", "parents", { multiEntry: true });
        const heads = db.createObjectStore("heads");
        heads.createIndex("time", ["event.createdAt", "event.message"]);
        heads.createIndex("kind", ["event.body.kind", "event.createdAt", "event.message"]);
        db.createObjectStore("files");
        db.createObjectStore("sizes");
        db.createObjectStore("outbox");
        db.createObjectStore("drafts");
        db.createObjectStore("state");
        db.createObjectStore("missing").createIndex("priority", "priority");
      },
      blocking() {
        db.close();
      },
    });
    return new Journal(db);
  }
  close() {
    this.listeners.clear();
    this.channel?.close();
    this.channel = undefined;
    this.db.close();
  }
  subscribe(fn: (n: Notice) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit(n: Notice, broadcast = true) {
    if (broadcast) this.channel?.postMessage(n);
    for (const fn of this.listeners) fn(n);
  }
  async backup(options: BackupOptions = {}) {
    const { makeArchive, maxRecords, maxMetadata } = await import("./archive");
    options.signal?.throwIfAborted();
    const tx = this.db.transaction(["state", "events", "heads"]);
    const source = tx.objectStore("events");
    const cursor = readCursor(await tx.objectStore("state").get("sync"));
    if (cursor && !complete(cursor))
      throw Error("Finish downloading earlier entries and files before backing up.");
    const count = await source.count();
    if (!count) throw Error("There are no saved entries yet.");
    if (count > maxRecords) throw Error("This journal is too large for one backup.");
    const entries: JournalEvent[] = [];
    const encoder = new TextEncoder();
    let bytes = 0;
    // One consistent read transaction. No draft files are ever enumerated.
    while (entries.length < count) {
      options.signal?.throwIfAborted();
      const prev = entries.at(-1);
      const page = await source.getAll(
        prev ? IDBKeyRange.lowerBound(prev.id, true) : undefined,
        128,
      );
      if (!page.length) throw historyError();
      for (const e of page) {
        bytes += encoder.encode(JSON.stringify(e)).length + 1;
        if (bytes > maxMetadata) throw Error("This journal is too large for one backup.");
        entries.push(e);
      }
    }
    // A missing sibling has no children. Parent integrity alone won't
    // catch the loss of that version, but the head's revision count will.
    const heads = tx.objectStore("heads");
    const totals = new Map<string, number>();
    let last: string | undefined;
    for (;;) {
      const page = await heads.getAll(last ? IDBKeyRange.lowerBound(last, true) : undefined, 128);
      for (const head of page) {
        last = head.event.message;
        if (totals.has(last)) throw historyError();
        totals.set(last, head.count);
      }
      if (page.length < 128) break;
      options.signal?.throwIfAborted();
    }
    await tx.done;
    for (const event of entries) {
      const n = totals.get(event.message);
      if (!n) throw historyError();
      if (n === 1) totals.delete(event.message);
      else totals.set(event.message, n - 1);
    }
    if (totals.size) throw historyError();
    return makeArchive(entries, (ref) => this.verified(ref, false), options);
  }

  async inspectBackup(file: Blob, signal?: AbortSignal) {
    await write(this.db, requireEmpty);
    const { openArchive } = await import("./archive");
    return (await openArchive(file, signal)).info;
  }

  async restoreBackup(file: Blob, expected: BackupInfo, options: BackupOptions = {}) {
    const { openArchive } = await import("./archive");
    const archive = await openArchive(file, options.signal);
    if (archive.info.digest !== expected.digest)
      throw Error("This backup changed. Choose it again.");
    const blobs = new Map<string, Blob | ArrayBuffer>();
    // Finish IO, hashing and conversion before the transaction. A changed
    // file can never substitute unverified bytes after the user confirms.
    for await (const { ref, data, markdown } of archive.objects(options)) {
      blobs.set(
        ref.digest,
        markdown ? data : await this.storage(new Blob([data], { type: ref.type })),
      );
    }
    const { events, heads } = archive.contents;
    const signal = options.signal;
    signal?.throwIfAborted();
    await write(this.db, async (tx) => {
      await requireEmpty(tx);
      signal?.throwIfAborted();
      const abort = () => {
        try {
          tx.abort();
        } catch {
          /* Already committed. */
        }
      };
      signal?.addEventListener("abort", abort, { once: true });
      let batch: Promise<unknown>[] = [];
      try {
        const records = tx.objectStore("events"),
          pending = tx.objectStore("outbox");
        const files = tx.objectStore("files"),
          sizes = tx.objectStore("sizes");
        const latest = tx.objectStore("heads");
        // Older windows only know to refuse a pre-existing binding to
        // a different hub. Reserve their sync slot until explicit pairing.
        await tx.objectStore("state").add({ awaitingPairing: true }, "sync");
        await tx.objectStore("state").add(crypto.randomUUID(), "restored");
        for (const [digest, object] of blobs) {
          await files.add(object, digest);
          await sizes.add(object instanceof ArrayBuffer ? object.byteLength : object.size, digest);
        }
        for (const event of events.values()) {
          batch.push(records.add(event));
          batch.push(pending.add(event.id, [event.clock, event.id]));
          if (batch.length >= 256) {
            await Promise.all(batch);
            batch = [];
          }
        }
        for (const [id, head] of heads) {
          batch.push(latest.add({ ...head, tips: [...head.tips].sort() }, id));
          if (batch.length >= 256) {
            await Promise.all(batch);
            batch = [];
          }
        }
        await Promise.all(batch);
        await tx.done;
      } catch (error) {
        // An interrupted transaction can throw synchronously while queuing
        // the next add. Observe rejections from all already issued requests
        // without yielding before write() can roll back the transaction.
        void Promise.allSettled(batch);
        throw error;
      } finally {
        signal?.removeEventListener("abort", abort);
      }
    });
    this.emit({ messages: [...heads.keys()], objects: [], local: true });
  }

  async page({ edge, newer = false, limit = 40, kind }: LoadOptions = {}) {
    const tx = this.db.transaction("heads");
    const since = edge ?? [newer ? 0 : Number.MAX_SAFE_INTEGER, newer ? "" : "~"];
    const range = kind
      ? IDBKeyRange.bound(
          [kind, ...(newer ? since : [0, ""])],
          [kind, ...(newer ? [Number.MAX_SAFE_INTEGER, "~"] : since)],
          newer,
          !newer,
        )
      : newer
        ? IDBKeyRange.lowerBound(since, true)
        : IDBKeyRange.upperBound(since, true);
    const index = tx.store.index(kind ? "kind" : "time");
    const direction = newer ? "next" : "prev";
    // One request per bounded page. Earlier WebViews still need a cursor
    // for reverse reads. idb wraps new browser methods even when the
    // installed DOM types don't yet expose the overload.
    const batch = index as typeof index & {
      getAllRecords?: (options: {
        query: IDBKeyRange;
        count: number;
        direction: IDBCursorDirection;
      }) => Promise<{ value: Head }[]>;
    };
    if (batch.getAllRecords) {
      const entries = await batch.getAllRecords({ query: range, count: limit + 1, direction });
      const rows = entries.slice(0, limit).map((r) => r.value);
      return { rows: newer ? rows : rows.reverse(), more: entries.length > limit };
    }
    if (newer) {
      const rows = await index.getAll(range, limit + 1);
      return { rows: rows.slice(0, limit), more: rows.length > limit };
    }
    // Older WebKit has only forward getAll. Find the boundary using keys,
    // then fetch the entire ascending page in the same transaction. Both
    // indexes end with the message UUID, so no equal timestamps are lost.
    const tail = await index.openKeyCursor(range, "prev");
    if (!tail || !limit) return { rows: [] as Head[], more: !!tail };
    const extra = await tail.advance(limit);
    const window = extra ? IDBKeyRange.bound(extra.key, range.upper, true, range.upperOpen) : range;
    const rows = await index.getAll(window, limit);
    return { rows, more: !!extra };
  }
  // Read only the six visible weeks, even when the selected dates are
  // years apart. Include the full ±14-hour range of capture offsets. The
  // calendar needs one target per day, never attachment or document bytes.
  async calendarDays(start: number, kind?: LoadOptions["kind"], signal?: AbortSignal) {
    const day = 86_400_000,
      margin = 14 * 3_600_000,
      end = start + 42 * day;
    const from = start - margin,
      until = end + margin;
    if (!Number.isSafeInteger(start) || start % day !== 0) throw Error("Invalid start of week.");
    const dates = new Map<number, { message: string; count: number }>();
    await this.scanHeads(
      ({ event }) => {
        const stamp = Math.floor((event.createdAt + event.offset * 60_000) / day) * day;
        if (stamp < start || stamp >= end) return;
        const mark = dates.get(stamp);
        if (mark) {
          mark.count++;
          // Documents is the one newest-first view.
          if (kind === "document") mark.message = event.message;
        } else dates.set(stamp, { message: event.message, count: 1 });
      },
      { from, until, kinds: kind ? [kind] : undefined, signal },
    );
    return dates;
  }

  // A single read transaction gives the calendar and virtual folders a
  // consistent view across pages, without reading history or object bytes.
  async scanHeads(
    visit: (head: Head) => void,
    {
      from = 0,
      until = Number.MAX_SAFE_INTEGER,
      kinds,
      signal,
    }: {
      from?: number;
      until?: number;
      kinds?: readonly JournalBody["kind"][];
      signal?: AbortSignal;
    } = {},
  ) {
    signal?.throwIfAborted();
    const index = this.db.transaction("heads").store.index(kinds ? "kind" : "time");
    for (const kind of kinds ?? [undefined]) {
      const prefix = kind ? [kind] : [];
      let lower = [...prefix, from, ""];
      const upper = [...prefix, until, ""];
      for (;;) {
        const rows = await index.getAll(IDBKeyRange.bound(lower, upper, true, true), 256);
        signal?.throwIfAborted();
        for (const row of rows) visit(row);
        if (rows.length < 256) break;
        lower = [...prefix, ...order(rows[rows.length - 1])];
      }
    }
  }
  head(message: string) {
    return this.db.get("heads", message);
  }
  event(id: string) {
    return this.db.get("events", id);
  }
  // Quotes are local, immutable references. A later edit may change where
  // the message is shown, but never which version the author quoted.
  async quotation(reply: JournalReply) {
    const tx = this.db.transaction(["events", "heads"]);
    const [event, head] = await Promise.all([
      tx.objectStore("events").get(reply.revision),
      tx.objectStore("heads").get(reply.message),
    ]);
    if (event?.message === reply.message && head?.event.message === reply.message)
      return { event, head };
  }
  async versions(message: string) {
    return (await this.db.getAllFromIndex("events", "message", message)).sort((a, b) =>
      compareRevisions(b, a),
    );
  }
  count() {
    return this.db.count("heads");
  }
  // Confirm committed bytes at the point of use, including before a PUT.
  // A damaged object stays in place until its replacement has been verified.
  // Never send an unsaved draft's digest to the hub.
  private async verified(ref: ObjectRef, requestRepair = true) {
    let failure = "Journal attachment check failed.";
    async function check(stored: Blob | ArrayBuffer) {
      const size = stored instanceof ArrayBuffer ? stored.byteLength : stored.size;
      if (size !== ref.size) return;
      let bytes: ArrayBuffer;
      try {
        bytes = stored instanceof ArrayBuffer ? stored : await stored.arrayBuffer();
      } catch {
        failure = "This journal attachment could not be read.";
        return;
      }
      if ((await sha(bytes)) === ref.digest) return bytes;
    }
    const stored = await this.db.get("files", ref.digest);
    if (stored) {
      const bytes = await check(stored);
      if (bytes) return bytes;
      if (!requestRepair) throw new InvalidAttachment(failure);
    } else if (!requestRepair || (await this.db.getKey("missing", ref.digest))) return;

    // A second window may have replaced the file during the read. Queue
    // the repair and snapshot the current file together. A later install
    // already clears this request atomically with its verified bytes.
    const repair = crypto.randomUUID();
    const current = await write(this.db, async (tx) => {
      if ((await tx.objectStore("sizes").get(ref.digest)) !== ref.size) return;
      const requests = tx.objectStore("missing");
      if (await requests.getKey(ref.digest)) return;
      const priority = ref.type === "text/markdown" ? 0 : 1;
      await requests.add({ ref, priority, repair }, ref.digest);
      return tx.objectStore("files").get(ref.digest);
    });
    if (current) {
      const bytes = await check(current);
      if (bytes) {
        await write(this.db, async (tx) => {
          const requests = tx.objectStore("missing");
          if ((await requests.get(ref.digest))?.repair === repair)
            await requests.delete(ref.digest);
        });
        return bytes;
      }
    }
    if (stored || current) throw new InvalidAttachment(failure);
  }
  async object(ref: ObjectRef) {
    const bytes = await this.verified(ref);
    return bytes ? asBlob(bytes, ref) : undefined;
  }
  async documentText(ref: ObjectRef) {
    if (ref.type !== "text/markdown") throw Error("This entry is not a document.");
    const bytes = await this.verified(ref);
    if (bytes) return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  }
  async markdown(event: JournalEvent) {
    if (event.body.kind !== "document") throw Error("This entry is not a document.");
    const text = await this.documentText(event.body.file);
    if (text === undefined) throw Error("This document hasn’t downloaded yet.");
    return text;
  }
  private async probe() {
    const key = "probe-" + this.actor;
    try {
      // A crash or a failed delete must leave no marker object behind.
      await write(this.db, async (tx) => {
        const files = tx.objectStore("files");
        await files.put(new Blob(["."]), key);
        await files.delete(key);
      });
      return true;
    } catch (error) {
      if (error instanceof DOMException && ["UnknownError", "DataCloneError"].includes(error.name))
        return false;
      throw error;
    }
  }
  private async storage(file: Blob) {
    const result = (this.blobs ??= this.probe());
    try {
      return (await result) ? file : file.arrayBuffer();
    } catch (error) {
      if (this.blobs === result) this.blobs = undefined;
      throw error;
    }
  }
  async send(
    body: JournalBody,
    options: {
      parents?: readonly JournalEvent[];
      files?: Packed[];
      draft?: Draft;
      requireDraft?: boolean;
      reply?: JournalReply;
      when?: Instant;
      id?: string;
    } = {},
  ) {
    // Resolve exactly the versions the author saw. Each extra revision uses
    // one parent slot for the previous merge, leaving room for 63 more tips.
    const { parents = [], when = now() } = options;
    const limit = 64;
    if (parents.length > limit && new Set(parents.map((p) => p.id)).size !== parents.length)
      throw Error("Duplicate journal revision in merge.");
    const partial: JournalEvent[] = [];
    let group = parents.slice(0, limit);
    for (let i = limit; i < parents.length; i += limit - 1) {
      const merged = createEvent(body, this.actor, group, when);
      partial.push(merged);
      group = [merged, ...parents.slice(i, i + limit - 1)];
    }
    const event = createEvent(body, this.actor, group, when, options.id, options.reply);
    const expected = references(event);
    const data = new Map<string, Blob | ArrayBuffer>();
    for (const { ref, blob } of options.files ?? []) {
      if (
        !expected.some((r) => r.digest === ref.digest && r.size === blob.size) ||
        (await hash(blob)) !== ref.digest
      )
        throw Error("Unexpected journal attachment.");
      data.set(
        ref.digest,
        event.body.kind === "document"
          ? (encoded.get(blob) ?? (await blob.arrayBuffer()))
          : await this.storage(blob),
      );
    }
    await write(this.db, async (tx) => {
      for (const [key, bytes] of data) {
        // These bytes have been verified above. They can also repair a
        // damaged local copy of an existing file.
        await tx.objectStore("files").put(bytes, key);
        await tx.objectStore("missing").delete(key);
      }
      for (const merged of partial) await append(tx, merged, true);
      await append(tx, event, true);
      // A background checkpoint must still own the draft in the same
      // transaction. Only an explicit save may fork a competing version.
      const removed = options.draft && (await dropDraft(tx, options.draft));
      if (options.requireDraft && !removed)
        throw new DraftChanged("This draft changed in another window.");
    });
    this.emit({ messages: [event.message], objects: [...data.keys()], local: true });
    return event;
  }
  draft(id: string) {
    return this.db.get("drafts", id);
  }
  async resume(id: string) {
    const tx = this.db.transaction(["drafts", "files"]);
    const draft = await tx.objectStore("drafts").get(id);
    if (!draft?.attachment) return { draft };
    const files = await Promise.all(
      draftRefs(draft).map(async (ref) => {
        const stored = await tx.objectStore("files").get(localKey(id, ref));
        if (!stored) throw Error("Your unsent attachment could not be read.");
        return { ref, blob: asBlob(stored, ref) };
      }),
    );
    return { draft, staged: { body: draft.attachment, files } };
  }
  // The private copy might be the only original (a pasted image or
  // camera capture). Do not fetch it from the committed object namespace.
  async draftPhoto(draft: Draft, index: number) {
    const tx = this.db.transaction(["drafts", "files"]);
    const saved = await tx.objectStore("drafts").get(draft.id);
    if (saved?.token !== draft.token || saved.attachment?.kind !== "photos")
      throw new DraftChanged("This photo draft changed in another window.");
    const photo = saved.attachment.photos[index];
    const data = photo && (await tx.objectStore("files").get(localKey(draft.id, photo.file)));
    if (!data) throw Error("The original photo is unavailable.");
    const file = new File([data], photo.name, {
      type: photo.file.type,
      lastModified: photo.modifiedAt,
    });
    if (file.size !== photo.file.size || (await hash(file)) !== photo.file.digest)
      throw new InvalidAttachment("The original photo could not be verified.");
    return file;
  }
  // Recovery only. Inspect one file at a time after resume or Send fails.
  // Do not turn an incomplete album into a smaller, sendable draft.
  async inspectDraft(id: string) {
    const draft = await this.draft(id);
    if (!draft) return { status: "gone" as const };
    const damage: DraftDamage[] = [];
    for (const [index, ref] of draftRefs(draft).entries()) {
      const stored = await this.db.get("files", localKey(id, ref));
      if (!stored) {
        damage.push({ index, ref, reason: "missing" });
        continue;
      }
      if ((stored instanceof ArrayBuffer ? stored.byteLength : stored.size) !== ref.size) {
        damage.push({ index, ref, reason: "size" });
        continue;
      }
      let bytes: ArrayBuffer;
      try {
        bytes = stored instanceof ArrayBuffer ? stored : await stored.arrayBuffer();
      } catch {
        damage.push({ index, ref, reason: "unreadable" });
        continue;
      }
      if ((await sha(bytes)) !== ref.digest) damage.push({ index, ref, reason: "digest" });
    }
    if ((await this.draft(id))?.token !== draft.token)
      throw new DraftChanged(
        "This draft changed in another window. Open the latest draft to continue.",
      );
    if (damage.length) return { status: "damaged" as const, draft, damage };
    return { status: "ready" as const, draft, damage };
  }
  async saveDraft(
    draft: Draft,
    expected?: { token?: string; restore?: false } | { token: string; restore: true },
    media?: Packed[],
  ) {
    if (draft.reply !== undefined && !journalReplySchema.safeParse(draft.reply).success)
      throw Error("Invalid journal reply.");
    const next = draftRefs(draft);
    const incoming = new Map<string, Blob | ArrayBuffer>();
    for (const { ref, blob } of media ?? []) {
      if (
        !next.some((f) => f.digest === ref.digest && f.size === blob.size) ||
        (await hash(blob)) !== ref.digest
      )
        throw Error("Unexpected draft attachment.");
      incoming.set(ref.digest, await this.storage(blob));
    }
    await write(this.db, async (tx) => {
      const drafts = tx.objectStore("drafts"),
        files = tx.objectStore("files");
      const old = await drafts.get(draft.id);
      if (expected && old?.token !== expected.token)
        throw new DraftChanged(
          "This draft changed in another window. Send your version to keep both.",
        );
      const before = draftRefs(old);
      for (const item of before) {
        if (!next.some((f) => f.digest === item.digest))
          await files.delete(localKey(draft.id, item));
      }
      for (const ref of next) {
        // Ordinary album edits reuse the staged originals. An explicit
        // restore can replace just the verified files the owner reselected.
        const bytes = incoming.get(ref.digest);
        const retained = before.some((f) => f.digest === ref.digest && f.size === ref.size);
        if (retained && !(expected?.restore && bytes)) continue;
        if (!bytes) throw Error("Missing unsent attachment.");
        await files.put(bytes, localKey(draft.id, ref));
        incoming.delete(ref.digest);
        before.push(ref);
      }
      await drafts.put(draft, draft.id);
    });
  }
  discard(draft: Draft) {
    return write(this.db, (tx) => dropDraft(tx, draft));
  }
  unsent() {
    return this.db.count("outbox");
  }
  missing() {
    return this.db.count("missing");
  }
  async pending(limit = 24, skip?: ReadonlySet<string>) {
    const tx = this.db.transaction(["outbox", "events"]);
    // Recheck the front for new parents. Read only IDs past held rows,
    // and load at most one batch of payloads in the same transaction.
    const queue = await tx.objectStore("outbox").getAll(undefined, limit + (skip?.size ?? 0));
    const ids = skip?.size ? queue.filter((id) => !skip.has(id)).slice(0, limit) : queue;
    return Promise.all(ids.map(async (id) => (await tx.objectStore("events").get(id))!));
  }
  async needs(limit = 12, previewsOnly = false) {
    return (
      await this.db.getAllFromIndex("missing", "priority", previewsOnly ? 0 : undefined, limit)
    ).map((n) => n.ref);
  }
  async cursor() {
    return readCursor(await this.db.get("state", "sync"));
  }
  async restored() {
    const id = await this.db.get("state", "restored");
    if (id !== undefined && typeof id !== "string") throw historyError();
    return id;
  }
  async bind(hub: string, restored?: string) {
    return write(this.db, async (tx) => {
      const state = tx.objectStore("state"),
        prior = readCursor(await state.get("sync"));
      // An offline or suspended window may still hold a request to connect
      // an empty Journal. Never let that request upload a restored diary.
      if ((await state.get("restored")) !== restored)
        throw Error("Journal was restored. Disconnect and connect again to sync these entries.");
      if (prior && prior.hub !== hub) throw Error("This journal is paired with a different hub.");
      // A legacy sync watermark alone cannot prove which SQLite log is
      // attached. Empty and strictly local journals can still start safely.
      if (
        prior &&
        !prior.history &&
        (prior.after ||
          prior.before ||
          (await tx.objectStore("events").count()) !== (await tx.objectStore("outbox").count()))
      )
        throw historyError();
      if (prior && complete(prior)) {
        // Recheck cursors written by builds that could finalize an orphan.
        const verified = readCursor(await state.get("verifiedParents"));
        if (verified?.after !== prior.after || verified?.hub !== hub)
          await verifyParents(tx, prior);
      }
      if (!prior) await state.put({ hub }, "sync");
      return prior ?? { hub };
    });
  }
  async receive(cursor: Cursor, events: readonly JournalEvent[], next: Cursor) {
    const batch = events.map(parseEvent);
    const changed = new Set<string>();
    await write(this.db, async (tx) => {
      const state = tx.objectStore("state"),
        before = readCursor(await state.get("sync"));
      if (!before || next.hub !== cursor.hub || !sameCursor(before, cursor))
        throw Error("Another window advanced journal sync.");
      const forward = complete(before);
      for (const event of batch)
        if (await append(tx, event, false, forward)) changed.add(event.message);
      if (complete(next)) {
        if (forward) await state.put(next, "verifiedParents");
        else await verifyParents(tx, next);
      }
      await state.put(next, "sync");
    });
    if (changed.size) this.emit({ messages: [...changed], objects: [], local: false });
  }
  async acknowledge(
    cursor: Cursor,
    events: readonly JournalEvent[],
    history: string,
  ): Promise<Cursor> {
    return write(this.db, async (tx) => {
      const state = tx.objectStore("state"),
        current = readCursor(await state.get("sync"));
      if (!current || current.hub !== cursor.hub) throw Error("Journal connection changed.");
      // Never let a stale receipt replace a newer one. If another tab
      // advanced first, retain the batch for an idempotent retry.
      if (!sameCursor(current, cursor)) return current;
      const next = { ...cursor, history };
      await state.put(next, "sync");
      for (const e of events) await tx.objectStore("outbox").delete([e.clock, e.id]);
      return next;
    });
  }
  async download(ref: ObjectRef, blob: Blob) {
    if (blob.size !== ref.size) throw new InvalidAttachment("Journal attachment check failed.");
    const bytes = await blob.arrayBuffer();
    if ((await sha(bytes)) !== ref.digest)
      throw new InvalidAttachment("Journal attachment check failed.");
    const data = ref.type === "text/markdown" ? bytes : await this.storage(blob);
    await write(this.db, async (tx) => {
      const pending = await tx.objectStore("missing").get(ref.digest);
      if (!pending) return;
      if (pending.ref.size !== blob.size) throw Error("Inconsistent attachment size.");
      await tx.objectStore("files").put(data, ref.digest);
      await tx.objectStore("missing").delete(ref.digest);
    });
    this.emit({ messages: [], objects: [ref.digest], local: false });
  }
}
