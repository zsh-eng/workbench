import "fake-indexeddb/auto";
import { afterEach, expect, it } from "vite-plus/test";
import { entryKey, resumeDraft } from "../src/journal/drafts";
import { createEvent, type JournalEvent } from "../src/journal/model";
import { DraftChanged, Journal, pack } from "../src/journal/store";
import { results } from "../src/journal/stream";

const text = (text: string) => ({ kind: "text" as const, text });
const target = (row: JournalEvent) => ({ message: row.message, revision: row.id });
let db: Journal;
async function open() {
  db = await Journal.open(crypto.randomUUID());
  return db;
}
afterEach(() => db?.close());

it("accepts a reply first and resolves the exact revision when its message arrives", async () => {
  const store = await open();
  const cursor = await store.bind("journal");
  const actor = crypto.randomUUID();
  const first = createEvent(text("Before dawn"), actor);
  const quoted = createEvent(text("Red ferry"), actor, [first]);
  const latest = createEvent(text("Green ferry"), actor, [quoted]);
  const reply = target(quoted);
  const response = createEvent(text("Tomorrow"), actor, [], undefined, undefined, reply);
  const next = { ...cursor, after: 1 };
  await store.receive(cursor, [response], next);
  expect(await store.quotation(reply)).toBeUndefined();
  expect(await store.needs()).toEqual([]);
  await store.receive(next, [first, quoted, latest], { ...next, after: 4 });
  expect(await store.quotation(reply)).toMatchObject({ event: quoted, head: { event: latest } });
  expect(await store.quotation({ ...reply, message: response.message })).toBeUndefined();
  expect((await store.head(response.message))?.event.body).toEqual(text("Tomorrow"));
  for await (const batch of results(store, "Red ferry", new AbortController().signal))
    expect(batch).toEqual([]);
});

it("keeps replies through caption, media, reopen and send without leaking into the next entry", async () => {
  const store = await open();
  const source = await store.send(text("First bell"));
  const reply = target(source);
  const writer = await resumeDraft(store, entryKey());
  const audio = await pack(new Blob(["wave"]), "audio/mp4");
  const body = { kind: "voice" as const, text: "", file: audio.ref, duration: 45, peaks: [5] };
  await writer.write("Listening");
  await writer.replyTo(reply);
  await writer.attach({ body, files: [audio] });
  await writer.write("Listening again");
  const resumed = await resumeDraft(store, entryKey());
  expect(resumed.current?.reply).toEqual(reply);
  await resumed.replyTo();
  expect((await store.draft(entryKey()))?.reply).toBeUndefined();
  expect(resumed.current?.text).toBe("Listening again");
  expect(await resumed.staged?.files[0].blob.text()).toBe("wave");
  await resumed.replyTo(reply);
  const version = await resumed.sending();
  const sent = await store.send(
    { ...body, text: resumed.current!.text },
    { draft: version.draft, reply: version.reply, files: resumed.staged?.files },
  );
  version.committed();
  expect(sent).toMatchObject({ v: 2, reply, body: { kind: "voice", text: "Listening again" } });
  expect(await store.draft(entryKey())).toBeUndefined();
  const edit = await store.send({ ...body, text: "Later" }, { parents: [sent] });
  expect(edit.reply).toEqual(reply);
  const editing = await resumeDraft(store, entryKey(edit), edit);
  await expect(editing.replyTo(target(source))).rejects.toThrow(/edit/);
  await resumed.write("Next entry");
  expect(resumed.current?.reply).toBeUndefined();
});

it("sends this window’s selected reply even if another writer owns the stored draft", async () => {
  const store = await open();
  const first = await store.send(text("First"));
  const second = await store.send(text("Second"));
  const writer = await resumeDraft(store, entryKey());
  await writer.write("My message");
  await writer.replyTo(target(first));
  const other = await resumeDraft(store, entryKey());
  await other.write("Other window");
  await expect(writer.replyTo(target(second))).rejects.toBeInstanceOf(DraftChanged);
  const version = await writer.sending();
  const sent = await store.send(text("My message"), { draft: version.draft, reply: version.reply });
  version.committed();
  expect(sent.reply).toEqual(target(second));
  expect(await store.draft(entryKey())).toEqual(other.current);
});

it("rejects two backfilled edits that point to different originals before their parent arrives", async () => {
  const store = await open();
  const cursor = await store.bind("journal");
  const actor = crypto.randomUUID();
  const source = createEvent(text("Original"), actor);
  const other = createEvent(text("Other"), actor);
  const root = createEvent(text("Yes"), actor, [], undefined, undefined, target(source));
  const a = createEvent(text("Oui"), actor, [root]);
  const b = createEvent(text("Ja"), actor, [root]);
  const before = { ...cursor, before: 2, after: 3 };
  await store.receive(cursor, [a], before);
  await expect(
    store.receive(before, [{ ...b, reply: target(other) }], { ...before, before: 1 }),
  ).rejects.toThrow(/reply/);
  expect(await store.cursor()).toEqual(before);
  expect(await store.event(b.id)).toBeUndefined();
  await store.receive(before, [b, root], { ...cursor, after: 3 });
  expect((await store.head(root.message))?.count).toBe(3);
});
