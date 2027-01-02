import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  InvalidAttachment,
  Journal,
  order,
  pack,
  packMarkdown,
  type Draft,
  type Head,
} from "../src/journal/store";
import {
  createEvent,
  localDay,
  parseEvent,
  validateParents,
  type JournalEvent,
} from "../src/journal/model";

const open: Journal[] = [];
async function db(name: string = crypto.randomUUID()) {
  const handle = await Journal.open(name);
  open.push(handle);
  return handle;
}
afterEach(() => {
  for (const handle of open.splice(0)) handle.close();
  vi.restoreAllMocks();
});
const note = (text: string) => ({ kind: "text" as const, text });
const id = (n: number) => "16ac865b-6f88-412f-b565-" + n.toString(16).padStart(12, "0");
const actor = crypto.randomUUID();
const now = { at: Date.UTC(2026, 11, 30, 18), offset: 480 };

it("upgrades v1 in place and blocks stale clients from stripping replies", async () => {
  const name = crypto.randomUUID();
  // Match the shipped v1 stores and its existing versionchange handler.
  const legacy = await openDB(name, 1, {
    upgrade(old) {
      const events = old.createObjectStore("events", { keyPath: "id" });
      events.createIndex("message", "message");
      events.createIndex("parent", "parents", { multiEntry: true });
      const heads = old.createObjectStore("heads");
      heads.createIndex("time", ["event.createdAt", "event.message"]);
      heads.createIndex("kind", ["event.body.kind", "event.createdAt", "event.message"]);
      for (const key of ["files", "sizes", "outbox", "drafts", "state"]) old.createObjectStore(key);
      old.createObjectStore("missing").createIndex("priority", "priority");
    },
    blocking() {
      legacy.close();
    },
  });
  const file = await packMarkdown("My original document");
  const original = createEvent(
    { kind: "document", title: "Pier", text: "", file: file.ref },
    actor,
    [],
    now,
  );
  const draft = { id: "message:new", token: crypto.randomUUID(), updatedAt: now.at, text: "Draft" };
  const cursor = { hub: crypto.randomUUID(), after: 0, history: "0" };
  const head = { event: original, count: 1, tips: [original.id] };
  await legacy.put("events", original);
  await legacy.put("heads", head, original.message);
  await legacy.put("files", await file.blob.arrayBuffer(), file.ref.digest);
  await legacy.put("sizes", file.ref.size, file.ref.digest);
  await legacy.put("outbox", original.id, [original.clock, original.id]);
  await legacy.put("drafts", draft, draft.id);
  await legacy.put("state", cursor, "sync");

  const current = await db(name);
  expect(() => legacy.transaction("drafts", "readwrite")).toThrow();
  expect((await current.page({ kind: "document" })).rows).toEqual([head]);
  expect(await current.versions(original.message)).toEqual([original]);
  expect(await current.markdown(original)).toBe("My original document");
  expect(await current.pending()).toEqual([original]);
  expect(await current.draft(draft.id)).toEqual(draft);
  expect(await current.cursor()).toEqual(cursor);
  const reply = { message: original.message, revision: original.id };
  const sent = await current.send(note("Follow-up"), { reply });
  await expect(openDB(name, 1)).rejects.toMatchObject({ name: "VersionError" });
  expect((await current.event(sent.id))?.reply).toEqual(reply);
});

it("keeps recorded days parseable at both ends of the permitted clock range", () => {
  for (const [createdAt, offset] of [
    [0, -840],
    [253402300799999, 840],
  ]) {
    expect(Date.parse(localDay({ createdAt, offset }))).toBe(
      Math.floor((createdAt + offset * 60_000) / 86_400_000) * 86_400_000,
    );
  }
});

it("anchors an edit on the original calendar day across a clock rollback and travel", async () => {
  const store = await db();
  const first = await store.send(note("Lunch"), { when: now });
  const second = await store.send(note("Supper"), { when: { at: now.at + 1, offset: -240 } });
  const early = { at: now.at - 86400000, offset: -300 };
  const changed = await store.send(note("Brunch"), { parents: [first], when: early });
  expect(localDay(changed)).toBe("2026-12-31");
  expect(changed.editedAt).toBe(early.at);
  expect((await store.page()).rows.map((r) => r.event)).toEqual([changed, second]);
  expect(await store.versions(first.id)).toEqual([changed, first]);
  expect(await store.unsent()).toBe(3);
});

it("pages backwards and forwards using a stable tie-break without reading file bodies", async () => {
  const store = await db();
  const doc = await pack(new Blob(["# Quiet\n\nMy longer entry"]), "text/markdown");
  const entry = await store.send(
    { kind: "document", title: "Quiet", text: "My longer entry", file: doc.ref },
    { files: [doc], when: now },
  );
  const ids = [entry.id];
  for (let i = 0; i < 41; i++) ids.push((await store.send(note(String(i)), { when: now })).id);
  ids.sort();
  const read = vi.spyOn(IDBObjectStore.prototype, "get");
  const one = await store.page({ limit: 20 });
  const two = await store.page({ limit: 20, edge: order(one.rows[0]) });
  const last = await store.page({ limit: 20, edge: order(two.rows[0]) });
  const next = await store.page({ limit: 20, edge: order(two.rows.at(-1)!), newer: true });
  expect(last.more).toBe(false);
  expect([...last.rows, ...two.rows, ...one.rows].map((h) => h.event.message)).toEqual(ids);
  expect(next.rows).toEqual(one.rows);
  expect((await store.page({ kind: "document" })).rows.map((h) => h.event)).toEqual([entry]);
  expect(read).not.toHaveBeenCalled();
  expect(await store.markdown(entry)).toBe("# Quiet\n\nMy longer entry");
});
it("rolls back missing or mismatched media and never clears a replacement draft", async () => {
  const store = await db();
  const original = await pack(new Blob(["original"]), "image/jpeg");
  const thumb = await pack(new Blob(["small"]), "image/jpeg");
  const body = {
    kind: "photos" as const,
    text: "A caption",
    photos: [
      {
        file: original.ref,
        preview: thumb.ref,
        name: "Cam.jpg",
        width: 300,
        height: 200,
        takenAt: now.at,
      },
    ],
  };
  const draft: Draft = { id: "compose", updatedAt: 1, text: "Draft", token: "old" };
  await store.saveDraft(draft);
  await expect(store.send(body, { files: [thumb], draft })).rejects.toThrow(/attachment/);
  await expect(
    store.send(body, { files: [thumb, { ...original, blob: new Blob(["tampered"]) }], draft }),
  ).rejects.toThrow();
  expect(await store.count()).toBe(0);
  expect(await store.unsent()).toBe(0);
  expect(await store.object(thumb.ref)).toBeUndefined();
  expect(await store.draft("compose")).toEqual(draft);
  const fresh = { ...draft, token: "new" };
  await store.saveDraft(fresh);
  const message = await store.send(body, { files: [thumb, original], draft });
  expect(await store.draft("compose")).toEqual(fresh);
  const edited = await store.send(
    { ...body, text: "At dawn" },
    { parents: [message], draft: fresh },
  );
  expect(await store.draft("compose")).toBeUndefined();
  const isolated = await db();
  expect(await isolated.count()).toBe(0);
  expect((await store.head(message.id))?.event).toEqual(edited);
  expect((await store.page({ kind: "photos" })).rows).toHaveLength(1);
  expect((await store.page({ kind: "place" })).rows).toHaveLength(0);
  const wrong = { ...original.ref, size: original.ref.size + 1 };
  await expect(
    store.send({ ...body, photos: [{ ...body.photos[0], file: wrong }] }),
  ).rejects.toThrow(/size/);
  expect(await store.count()).toBe(1);
  expect(await (await store.object(original.ref))?.text()).toBe("original");
});

it("rejects an inconsistent event with its entire page, cursor included", async () => {
  const store = await db();
  const cursor = await store.bind("private");
  const first = createEvent(note("First"), actor);
  const clash = { ...first, body: note("Something else") };
  await expect(store.receive(cursor, [first, clash], { ...cursor, after: 2 })).rejects.toThrow();
  expect(await store.count()).toBe(0);
  expect(await store.cursor()).toEqual(cursor);
  await store.receive(cursor, [first], { ...cursor, after: 1 });
  await expect(store.receive(cursor, [first], { ...cursor, after: 2 })).rejects.toThrow();
  await expect(store.bind("another")).rejects.toThrow();
  expect((await store.cursor())?.after).toBe(1);
});

function branches(count: number) {
  const root = createEvent(note("Original"), id(1), [], now, id(2));
  const tips = Array.from({ length: count }, (_, n) =>
    createEvent(note("Edit " + n), id(1), [root], now, id(n + 3)),
  );
  return { root, tips };
}

it("merges 128 selected tips in replayable batches while preserving unseen edits", async () => {
  const store = await db();
  const { root, tips } = branches(129);
  const selected = tips.slice(0, 128);
  const cursor = await store.bind("personal");
  await store.receive(cursor, [root, ...tips], cursor);
  // A concurrent edit replaces one of the selected tips before the author sends.
  const late = createEvent(note("Still editing"), id(1), [selected[0]], now, id(200));
  await store.receive(cursor, [late], cursor);
  const notify = vi.fn();
  store.subscribe(notify);
  const when = { at: now.at + 5, offset: -300 };
  const body = note("Combined");
  const result = await store.send(body, { parents: selected, when, id: id(201) });
  const chain = await store.pending();
  expect(chain.map((e) => e.parents.length)).toEqual([64, 64, 2]);
  expect(chain.map((e) => e.clock)).toEqual([3, 4, 5]);
  expect(result).toEqual(chain[2]);
  expect(result.id).toBe(id(201));
  expect(notify).toHaveBeenCalledTimes(1);

  const known = [root, ...tips, late];
  const wire = chain.map((event) => parseEvent(JSON.parse(JSON.stringify(event))));
  const groups = [
    selected.slice(0, 64),
    [wire[0], ...selected.slice(64, 127)],
    [wire[1], selected[127]],
  ];
  for (const [i, event] of wire.entries()) {
    validateParents(event, groups[i]);
    expect(event).toEqual(createEvent(body, store.actor, groups[i], when, event.id));
  }
  const head = {
    event: result,
    count: known.length + chain.length,
    tips: [result.id, tips[128].id, late.id].sort(),
  };
  expect(await store.head(root.id)).toEqual(head);
  const replica = await db();
  const at = await replica.bind("personal");
  await replica.receive(at, [...known, ...wire].reverse(), at);
  await replica.receive(at, wire, at);
  expect(await replica.head(root.id)).toEqual(head);
  expect(await replica.versions(root.id)).toEqual(await store.versions(root.id));
  expect(await replica.unsent()).toBe(0);
});

it("rolls back partial merges and preserves the draft if the last parent is missing", async () => {
  const store = await db();
  const { root, tips } = branches(65);
  const cursor = await store.bind("personal");
  await store.receive(cursor, [root, ...tips.slice(0, 64)], cursor);
  const before = await store.head(root.id);
  const file = await packMarkdown("Still a draft");
  const body = { kind: "document" as const, title: "Merge", text: "", file: file.ref };
  const draft = { id: "merge", token: "mine", updatedAt: 1, text: "Still a draft" };
  await store.saveDraft(draft);
  const send = (parents: JournalEvent[]) =>
    store.send(body, { parents, files: [file], draft, when: now });
  await expect(send(tips)).rejects.toThrow(/missing a parent/);
  await expect(send([...tips.slice(0, 64), tips[0]])).rejects.toThrow(/Duplicate/);
  expect(await store.head(root.id)).toEqual(before);
  expect(await store.unsent()).toBe(0);
  expect(await store.object(file.ref)).toBeUndefined();
  expect(await store.draft(draft.id)).toEqual(draft);
  await store.receive(cursor, [tips[64]], cursor);
  const merged = await send(tips);
  expect((await store.pending()).map((e) => e.parents.length)).toEqual([64, 2]);
  expect((await store.head(root.id))?.tips).toEqual([merged.id]);
  expect(await store.markdown(merged)).toBe(draft.text);
  expect(await store.draft(draft.id)).toBeUndefined();
});

it("rejects missing parents on the first complete page or a forward pull, atomically", async () => {
  const store = await db();
  const cursor = await store.bind("personal");
  const root = createEvent(note("Today"), actor, [], now, id(1));
  const edit = createEvent(note("Tonight"), actor, [root], now, id(2));
  const independent = createEvent(note("Afternoon"), actor, [], now, id(3));
  for (const position of [cursor, { ...cursor, after: 0 }]) {
    if (position !== cursor) await store.receive(cursor, [], position);
    await expect(
      store.receive(position, [independent, edit], { ...position, after: 2 }),
    ).rejects.toThrow("history");
    expect(await store.cursor()).toEqual(position);
    expect((await store.page()).rows).toEqual([]);
  }
  await store.receive({ ...cursor, after: 0 }, [root, edit], { ...cursor, after: 2 });
  expect((await store.head(root.id))?.event).toEqual(edit);
});

it("allows reverse history across restarts but verifies all parents when the gap closes", async () => {
  const key = crypto.randomUUID();
  let store = await db(key);
  const cursor = await store.bind("personal");
  const root = createEvent(note("Tea"), actor, [], now, id(1));
  const second = createEvent(note("Milk"), actor, [root], now, id(2));
  const third = createEvent(note("Sugar"), actor, [second], now, id(3));
  const backfill = { ...cursor, after: 3, before: 3 };
  const done = { ...cursor, after: 3 };
  await store.receive(cursor, [third], backfill);
  store.close();
  store = await db(key);
  await expect(store.receive(backfill, [root], done)).rejects.toThrow("history");
  expect(await store.cursor()).toEqual(backfill);
  expect(await store.versions(root.id)).toEqual([third]);
  await store.receive(backfill, [second, root], done);
  expect(await store.versions(root.id)).toEqual([third, second, root]);
  expect(await store.cursor()).toEqual(done);
});

const seedStart = Number(process.env.JOURNAL_SEED ?? 171);
const cases = Number(process.env.JOURNAL_CASES ?? (process.env.JOURNAL_SEED ? 1 : 8));
if (seedStart >>> 0 !== seedStart || !Number.isInteger(cases) || cases < 1 || cases > 4096)
  throw Error("Invalid Journal test seed or case count");
for (let k = 0; k < cases; k++) {
  const seed = (seedStart + k) >>> 0;
  it(
    "converges with forks, missed parents, duplicate deliveries and restarts, seed " + seed,
    async () => {
      let state = seed;
      const pick = (limit: number) => {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        return Math.floor((state / 4294967296) * limit);
      };
      const all: JournalEvent[] = [];
      for (let i = 0; i < 18; i++) {
        const parents = all.length
          ? [...new Set([all[pick(i)], ...(pick(3) === 0 ? [all[pick(i)]] : [])])]
          : [];
        all.push(
          createEvent(
            note("海 🌊 " + i),
            id(100 + pick(3)),
            parents,
            { at: now.at + pick(4), offset: 0 },
            id(i + 1),
          ),
        );
      }
      const expected = (items: JournalEvent[]): Head => {
        const superseded = new Set(items.flatMap((r) => r.parents));
        const tips = items
          .filter((e) => !superseded.has(e.id))
          .map((e) => e.id)
          .sort();
        const ranked = items
          .slice()
          .sort(
            (a, b) =>
              b.clock - a.clock ||
              b.editedAt - a.editedAt ||
              Number.parseInt(b.id.slice(-4), 16) - Number.parseInt(a.id.slice(-4), 16),
          );
        return { event: ranked[0], tips, count: items.length };
      };
      const key = crypto.randomUUID();
      let store = await db(key);
      let cursor = await store.bind("personal");
      const shuffled = all.concat(all.slice(0, 7));
      const delivered = new Map<string, JournalEvent>();
      for (let i = 0; shuffled.length; i++) {
        const batch: JournalEvent[] = [];
        for (let n = 1 + pick(6); n > 0 && shuffled.length; n--)
          batch.push(...shuffled.splice(pick(shuffled.length), 1));
        // Out-of-order delivery models a still-open historical backfill.
        const next = { ...cursor, after: all.length, before: shuffled.length || undefined };
        await store.receive(cursor, batch, next);
        for (const e of batch) delivered.set(e.id, e);
        if (pick(4) === 0) {
          store.close();
          store = await db(key);
          expect(await store.cursor()).toEqual(next);
        }
        cursor = next;
        expect(await store.head(all[0].id)).toEqual(expected([...delivered.values()]));
      }
      const result = await store.head(all[0].id);
      const merged = await store.send(note("Final"), {
        parents: all.filter((e) => result?.tips.includes(e.id)),
      });
      expect((await store.head(all[0].id))?.tips).toEqual([merged.id]);
      expect(await store.unsent()).toBe(1);
    },
  );
}

it("retries storage capability detection after a temporary quota error", async () => {
  const store = await db();
  const clip = await pack(new Blob(["voice"]), "audio/mp4");
  const send = () =>
    store.send(
      { kind: "voice", text: "test", file: clip.ref, duration: 500, peaks: [] },
      { files: [clip] },
    );
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => {
    throw new DOMException("Quota", "QuotaExceededError");
  });
  await expect(send()).rejects.toThrow(/Quota/);
  put.mockRestore();
  const saved = await send();
  expect(saved.body.kind).toBe("voice");
  expect(await (await store.object(clip.ref))?.text()).toBe("voice");
});

it("writes and reads Markdown offline without the browser's file loader", async () => {
  const store = await db();
  const markdown = "\uFEFF# Café 🌉\r\n\r\n聲音";
  const read = vi
    .spyOn(Blob.prototype, "arrayBuffer")
    .mockRejectedValue(new DOMException("offline", "NotReadableError"));
  try {
    for (const text of ["", markdown]) {
      const doc = await packMarkdown(text);
      const saved = await store.send(
        { kind: "document", file: doc.ref, text: "", title: "Night" },
        { files: [doc] },
      );
      expect(await store.markdown(saved)).toEqual(text);
    }
    expect(read).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
  }
});

it("reads an exact reverse page on engines without getAllRecords, even at repeated dates", async () => {
  const store = await db();
  const prev = Object.getOwnPropertyDescriptor(IDBIndex.prototype, "getAllRecords");
  Object.defineProperty(IDBIndex.prototype, "getAllRecords", {
    configurable: true,
    value: undefined,
  });
  try {
    for (let i = 0; i < 33; i++) {
      const text = "Day " + i;
      await store.send(
        i % 3 !== 0 ? note(text) : { kind: "place", latitude: 1, longitude: 1, text },
        { when: now },
      );
    }
    for (const kind of [undefined, "text", "place"] as const) {
      const { rows } = await store.page({ kind, newer: true, limit: 40 });
      for (const size of [0, 1, 8, 11, 22, 32, 33, 40]) {
        const page = await store.page({ kind, limit: size });
        expect(page.rows).toEqual(rows.slice(Math.max(0, rows.length - size)));
        expect(page.more).toBe(size < rows.length);
        const cutoff = 5;
        const earlier = await store.page({ kind, edge: order(rows[cutoff]), limit: size });
        expect(earlier.rows).toEqual(rows.slice(Math.max(0, cutoff - size), cutoff));
        expect(earlier.more).toBe(size < cutoff);
      }
    }
  } finally {
    if (prev) Object.defineProperty(IDBIndex.prototype, "getAllRecords", prev);
    else Reflect.deleteProperty(IDBIndex.prototype, "getAllRecords");
  }
});

const notReadable = () => new DOMException("unavailable", "NotReadableError");

it("queues unreadable committed originals and keeps them until a verified replacement arrives", async () => {
  const name = crypto.randomUUID();
  const store = await db(name);
  const voice = await pack(new Blob(["voice"]), "audio/mp4");
  const photo = await pack(new Blob(["photo"]), "image/jpeg");
  const thumb = await pack(new Blob(["thumb"]), "image/jpeg");
  await store.send(
    { kind: "voice", text: "Lunch", file: voice.ref, duration: 500, peaks: [] },
    { files: [voice] },
  );
  await store.send(
    {
      kind: "photos",
      text: "",
      photos: [{ file: photo.ref, preview: thumb.ref, width: 1, height: 1, name: "bay.jpg" }],
    },
    { files: [photo, thumb] },
  );
  const raw = await openDB(name);
  try {
    for (const { ref } of [voice, photo]) {
      await raw.put("files", new Blob(["xxxxx"]), ref.digest);
      const read = vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(notReadable());
      await expect(store.object(ref)).rejects.toThrow(InvalidAttachment);
      await expect(store.object(ref)).rejects.toThrow(InvalidAttachment);
      read.mockRestore();
      await expect(store.download(ref, new Blob(["yyyyy"]))).rejects.toThrow(InvalidAttachment);
      const retained: unknown = await raw.get("files", ref.digest);
      expect(retained instanceof Blob && (await retained.text())).toBe("xxxxx");
    }
    store.close();
    const reopened = await db(name);
    expect(await reopened.needs()).toHaveLength(2);
    for (const { ref, blob } of [voice, photo]) {
      expect(await reopened.needs()).toContainEqual(ref);
      await reopened.download(ref, blob);
      expect(await (await reopened.object(ref))?.text()).toBe(await blob.text());
    }
    expect(await reopened.missing()).toBe(0);
    expect(await reopened.unsent()).toBe(2);
  } finally {
    raw.close();
  }
});

it.each(["read", "digest"])(
  "ignores a stale %s failure after a second window repairs the file",
  async (failure) => {
    const name = crypto.randomUUID();
    const reader = await db(name);
    const writer = await db(name);
    const clip = await pack(new Blob(["voice"]), "audio/mp4");
    const body = { kind: "voice" as const, text: "", file: clip.ref, duration: 500, peaks: [] };
    await writer.send(body, { files: [clip] });
    const read = vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementationOnce(async () => {
      await writer.send(body, { files: [clip] });
      if (failure === "read") throw notReadable();
      return new Uint8Array(clip.ref.size).buffer;
    });
    expect(await (await reader.object(clip.ref))?.text()).toBe("voice");
    read.mockRestore();
    expect(await reader.count()).toBe(2);
    expect(await reader.needs()).toEqual([]);
    expect(await (await reader.object(clip.ref))?.text()).toBe("voice");
  },
);

it("never asks the hub for a draft, even when an unreadable orphan exists at its digest", async () => {
  const name = crypto.randomUUID();
  const store = await db(name);
  const clip = await pack(new Blob(["voice"]), "audio/mp4");
  const draft: Draft = {
    id: "compose",
    token: "mine",
    text: "Keep this caption",
    updatedAt: 1,
    attachment: { kind: "voice", text: "", file: clip.ref, duration: 500, peaks: [] },
  };
  await store.saveDraft(draft, {}, [clip]);
  expect(await store.object(clip.ref)).toBeUndefined();
  const raw = await openDB(name);
  try {
    await raw.put("files", clip.blob, clip.ref.digest);
    const read = vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(notReadable());
    await expect(store.object(clip.ref)).rejects.toThrow(InvalidAttachment);
    read.mockRestore();
    expect(await store.needs()).toEqual([]);
    expect(await store.draft(draft.id)).toEqual(draft);
    expect(await store.pending()).toEqual([]);
  } finally {
    raw.close();
  }
});

it("a successful recheck cannot cancel a newer repair for the same file", async () => {
  const name = crypto.randomUUID();
  const reader = await db(name),
    other = await db(name);
  const clip = await pack(new Blob(["voice"]), "audio/mp4");
  const bytes = await clip.blob.arrayBuffer();
  await reader.send(
    { kind: "voice", text: "", file: clip.ref, duration: 400, peaks: [] },
    { files: [clip] },
  );
  const raw = await openDB(name);
  try {
    vi.spyOn(Blob.prototype, "arrayBuffer")
      .mockRejectedValueOnce(notReadable())
      .mockImplementationOnce(async () => {
        expect(await other.needs()).toEqual([clip.ref]);
        await other.download(clip.ref, clip.blob);
        expect(await other.needs()).toEqual([]);
        await raw.put("files", new Blob(["wrong"]), clip.ref.digest);
        await expect(other.object(clip.ref)).rejects.toThrow(/check failed/);
        expect(await other.needs()).toEqual([clip.ref]);
        return bytes;
      });
    expect(await (await reader.object(clip.ref))?.text()).toBe("voice");
    expect(await reader.needs()).toEqual([clip.ref]);
    await reader.download(clip.ref, clip.blob);
    expect(await other.needs()).toEqual([]);
  } finally {
    raw.close();
  }
});

it("preserves a private caption until an explicit same-file restore succeeds", async () => {
  const name = crypto.randomUUID();
  const store = await db(name);
  const clip = await pack(new Blob(["voice"]), "audio/mp4");
  const draft: Draft = {
    id: "compose",
    token: "one",
    text: "Lunch",
    updatedAt: 1,
    attachment: { kind: "voice", text: "", file: clip.ref, duration: 500, peaks: [] },
  };
  await store.saveDraft(draft, {}, [clip]);
  const key = "draft:" + draft.id + ":" + clip.ref.digest;
  const raw = await openDB(name);
  try {
    const state = (reason: string) => ({
      status: "damaged",
      draft,
      damage: [{ index: 0, ref: clip.ref, reason }],
    });
    const read = vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(notReadable());
    expect(await store.inspectDraft(draft.id)).toEqual(state("unreadable"));
    read.mockRestore();
    await raw.put("files", new Blob(["wrong"]), key);
    expect(await store.inspectDraft(draft.id)).toEqual(state("digest"));
    await raw.put("files", new Blob(["x"]), key);
    expect(await store.inspectDraft(draft.id)).toEqual(state("size"));
    await raw.delete("files", key);
    await expect(store.resume(draft.id)).rejects.toThrow(/unsent/);
    expect(await store.inspectDraft(draft.id)).toEqual(state("missing"));
  } finally {
    raw.close();
  }
  const caption = { ...draft, token: "two", text: "Lunch at the pier" };
  await store.saveDraft(caption, { token: draft.token });
  await expect(
    store.saveDraft(draft, { token: draft.token, restore: true }, [clip]),
  ).rejects.toThrow(/window/);
  expect(await store.draft(draft.id)).toEqual(caption);
  const restored = { ...caption, token: "three" };
  const option = { token: caption.token, restore: true } as const;
  const wrong = await pack(new Blob(["wrong"]), "audio/mp4");
  await expect(store.saveDraft(restored, option, [wrong])).rejects.toThrow(/attachment/);
  expect(await store.draft(draft.id)).toEqual(caption);
  await store.saveDraft(restored, option, [clip]);
  expect(await store.inspectDraft(draft.id)).toEqual({
    status: "ready",
    draft: restored,
    damage: [],
  });
  const resumed = await store.resume(draft.id);
  expect(resumed.draft?.text).toBe(caption.text);
  expect(await resumed.staged?.files[0].blob.text()).toBe("voice");
  expect(await store.pending()).toEqual([]);
  expect(await store.needs()).toEqual([]);
  expect(await store.object(clip.ref)).toBeUndefined();
});

it("retries a transient failed read of the same attachment without changing its bytes", async () => {
  const blob = new Blob(["ocean"]);
  vi.spyOn(blob, "arrayBuffer").mockRejectedValueOnce(notReadable());
  await expect(pack(blob, "audio/mp4")).rejects.toThrow();
  expect((await pack(blob, "audio/mp4")).ref).toEqual(
    (await pack(new Blob(["ocean"]), "audio/mp4")).ref,
  );
});

it("targets the first visible entry on each recorded day without reading files", async () => {
  const store = await db(),
    start = Date.UTC(2024, 1, 26),
    hour = 3_600_000;
  const day = (n: number) => start + n * 24 * hour;
  const near = await store.send(note("Waterfront"), {
    when: { at: start - 14 * hour, offset: 840 },
  });
  await store.send(note("Late edit"), { parents: [near], when: { at: day(30), offset: -300 } });
  await store.send(note("Too early"), { when: { at: start - 14 * hour - 1, offset: 840 } });
  const leap = await store.send(note("Leap day"), { when: { at: day(4) + hour, offset: -300 } });
  const last = await store.send(note("West"), {
    when: { at: day(42) + 14 * hour - 1, offset: -840 },
  });
  await store.send(note("Too late"), { when: { at: day(42) + 14 * hour, offset: -840 } });
  const file = await packMarkdown("The start");
  const doc = { kind: "document" as const, title: "North", text: "", file: file.ref };
  await store.send(doc, { files: [file], when: { at: day(6), offset: 0 }, id: id(3) });
  await store.send(doc, { files: [file], when: { at: day(6), offset: 0 }, id: id(7) });
  const read = vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(notReadable());
  expect(await store.calendarDays(start)).toEqual(
    new Map([
      [start, { message: near.message, count: 1 }],
      [day(3), { message: leap.message, count: 1 }],
      [day(6), { message: id(3), count: 2 }],
      [day(41), { message: last.message, count: 1 }],
    ]),
  );
  expect(await store.calendarDays(start, "document")).toEqual(
    new Map([[day(6), { message: id(7), count: 2 }]]),
  );
  expect(await store.calendarDays(start, "photos")).toEqual(new Map());
  expect(read).not.toHaveBeenCalled();
  const abort = new AbortController();
  abort.abort();
  await expect(store.calendarDays(start, undefined, abort.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
});
it("reads a dense calendar day across equal timestamps and the epoch boundary", async () => {
  const store = await db(),
    at = 0;
  const start = Date.UTC(1969, 11, 29),
    west = Date.UTC(1969, 11, 31);
  const records = Array.from({ length: 310 }, (_, i) =>
    createEvent(note("Note " + i), actor, [], { at, offset: -120 }, id(310 - i)),
  );
  await store.send(note("East"), { when: { at, offset: 120 }, id: id(312) });
  const cursor = await store.bind("local");
  await store.receive(cursor, records, cursor);
  const list = await store.calendarDays(start, "text");
  expect(list.get(west)).toEqual({ count: 310, message: id(1) });
  expect(list.get(0)).toEqual({ count: 1, message: id(312) });
});

it("a document checkpoint atomically rejects a draft claimed in another tab", async () => {
  const store = await db();
  const draft: Draft = {
    id: "document:new",
    title: "Local",
    text: "First",
    token: "one",
    updatedAt: 1,
  };
  await store.saveDraft(draft);
  const file = await packMarkdown(draft.text);
  const peer = { ...draft, token: "two", text: "Other window" };
  await store.saveDraft(peer, { token: draft.token });
  const body = { kind: "document" as const, title: "Local", file: file.ref, text: "First" };
  await expect(store.send(body, { files: [file], draft, requireDraft: true })).rejects.toThrow(
    /another window/,
  );
  expect(await store.count()).toBe(0);
  expect(await store.unsent()).toBe(0);
  expect(await store.object(file.ref)).toBeUndefined();
  expect(await store.draft(draft.id)).toEqual(peer);
  const saved = await store.send(body, { files: [file], draft });
  expect(await store.markdown(saved)).toBe("First");
  expect(await store.draft(draft.id)).toEqual(peer);
});
