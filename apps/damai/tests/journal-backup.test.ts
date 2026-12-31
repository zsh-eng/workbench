import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { sha } from "../src/vault/records";
import { Journal, pack, packMarkdown } from "../src/journal/store";
import { createEvent } from "../src/journal/model";
import { syncJournal } from "../src/journal/sync";

const opened: Journal[] = [];
async function open(name: string = crypto.randomUUID()) {
  const db = await Journal.open(name);
  opened.push(db);
  return db;
}
afterEach(() => {
  while (opened.length) opened.pop()?.close();
  vi.restoreAllMocks();
});
const text = (text: string) => ({ kind: "text" as const, text });
const when = { at: Date.UTC(2026, 11, 30, 16), offset: 480 };
const markdown = "\uFEFF# Ferry\r\n\r\nSunrise 🌊\r\n下一班。\r\n";
async function journal() {
  const source = await open();
  const first = await source.send(text("The quietest part of the crossing."), { when });
  await source.send(text("An offline edit"), {
    parents: [first],
    when: { ...when, at: when.at - 30 },
  });
  await source.send(text("Another edit"), {
    parents: [first],
    when: { ...when, at: when.at - 100 },
  });
  const doc = await packMarkdown(markdown);
  const sent = await source.send(
    { kind: "document", title: "Ferry", text: "Sunrise", file: doc.ref },
    { files: [doc] },
  );
  const revised = await packMarkdown("New version");
  await source.send(
    { ...sent.body, kind: "document", title: "Sunrise", file: revised.ref },
    { parents: [sent], files: [revised] },
  );
  const image = await pack(new Blob(["a picture"]), "image/heic");
  const preview = await pack(new Blob(["thumbnail"]), "image/jpeg");
  const item = {
    name: "../../original.heic",
    width: 1280,
    height: 960,
    preview: preview.ref,
    file: image.ref,
    takenAt: when.at - 240,
  };
  await source.send(
    { kind: "photos", photos: [item, item], text: "Two frames" },
    { files: [image, preview] },
  );
  const voice = await pack(new Blob(["sound"]), "audio/mp4");
  await source.send(
    {
      kind: "voice",
      duration: 891,
      peaks: [1, 2, 255],
      text: "",
      transcript: "An early boat",
      file: voice.ref,
    },
    { files: [voice] },
  );
  await source.send({
    kind: "place",
    text: "The pier",
    label: "Jetty",
    latitude: 1.21,
    longitude: 103.8,
    accuracy: 3,
  });
  const privateFile = await pack(new Blob(["unsent voice"]), "audio/mp4");
  await source.saveDraft(
    {
      id: "message:new",
      token: crypto.randomUUID(),
      text: "unsent caption",
      updatedAt: 0,
      attachment: { kind: "voice", duration: 1200, text: "", file: privateFile.ref, peaks: [] },
    },
    undefined,
    [privateFile],
  );
  const archive = await source.backup();
  return { source, first, sent, ...archive };
}

it("restores each branch, recorded dates and original bytes, excluding drafts and session data", async () => {
  const { source, first, sent, info, file } = await journal();
  expect(info).toMatchObject({ entries: 5, revisions: 8, files: 5 });
  const raw = await file.text();
  expect(raw).not.toMatch(/unsent voice|unsent caption|\.tar\/|syncToken/);
  const name = crypto.randomUUID(),
    target = await open(name);
  const peek = await target.inspectBackup(file);
  expect(peek).toEqual(info);
  expect(await target.count()).toBe(0);
  await target.restoreBackup(file, peek);
  target.close();
  const copy = await open(name);
  expect(await copy.page()).toEqual(await source.page());
  expect(await copy.versions(first.message)).toEqual(await source.versions(first.message));
  expect(await copy.markdown(sent)).toBe(markdown);
  expect(await copy.pending()).toEqual(await source.pending());
  expect(await copy.missing()).toBe(0);
  expect(await copy.draft("message:new")).toBeUndefined();
  expect(await copy.cursor()).toBeUndefined();
  const { file: again, info: summary } = await copy.backup();
  expect(summary.files).toBe(info.files);
  expect(again.size).toBeGreaterThan(0);
  await expect(copy.restoreBackup(file, info)).rejects.toThrow("empty Journal");
});

it("leaves the destination untouched on corruption, foreign names, truncation, and extra bytes", async () => {
  const { file, info } = await journal();
  const db = await open();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const size = parseInt(String.fromCharCode(...bytes.slice(124, 135)), 8);
  const firstAsset = Math.ceil(size / 512) * 512 + 1536;
  for (const index of [
    0,
    100,
    148,
    156,
    257,
    512 + 15,
    512 + size,
    firstAsset - 512,
    firstAsset,
    firstAsset + 512,
    firstAsset + 1017,
    bytes.length - 1,
  ]) {
    const broken = bytes.slice();
    broken[index] ^= 1;
    await expect(db.restoreBackup(new Blob([broken]), info)).rejects.toThrow();
  }
  await expect(db.restoreBackup(file.slice(0, -1), info)).rejects.toThrow();
  await expect(db.restoreBackup(new Blob([file, "x"]), info)).rejects.toThrow();
  const switched = await journal();
  await expect(db.restoreBackup(switched.file, info)).rejects.toThrow("changed");
  expect(await db.count()).toBe(0);
  expect(await db.unsent()).toBe(0);
  expect(await db.restored()).toBeUndefined();
  await db.restoreBackup(file, info);
});

it("refuses a partial history, a missing file and an isolated child even with a local copy", async () => {
  const empty = await open();
  await expect(empty.backup()).rejects.toThrow("no saved entries");
  const db = await open();
  const c = await db.bind(crypto.randomUUID());
  const doc = await packMarkdown("Full text");
  const actor = crypto.randomUUID();
  const parent = createEvent(
    { kind: "document", title: "Paper", text: "Full", file: doc.ref },
    actor,
  );
  const child = createEvent(text("Later"), actor, [parent]);
  const partial = { ...c, before: 2, after: 2 };
  await db.receive(c, [child], partial);
  await expect(db.backup()).rejects.toThrow("Finish downloading");
  await db.receive(partial, [parent], { hub: c.hub, after: 2 });
  await expect(db.backup()).rejects.toThrow("Finish downloading");
  await db.download(doc.ref, doc.blob);
  expect((await db.backup()).info.revisions).toBe(2);
});

it("never overwrites an entry, private draft or pairing that wins the confirmation race", async () => {
  const { file, info } = await journal();
  for (const conflict of ["entry", "draft", "paired"]) {
    const name = crypto.randomUUID(),
      db = await open(name),
      tab = await open(name);
    await db.inspectBackup(file);
    if (conflict === "entry") await tab.send(text("Keep"));
    else if (conflict === "draft")
      await tab.saveDraft({ id: "message:new", token: "own", updatedAt: 0, text: "Keep" });
    else await tab.bind(crypto.randomUUID());
    await expect(db.restoreBackup(file, info)).rejects.toThrow("empty Journal");
    expect(await tab.count()).toBe(conflict === "entry" ? 1 : 0);
    expect(!!(await db.cursor())).toBe(conflict === "paired");
    expect((await db.draft("message:new"))?.text).toBe(conflict === "draft" ? "Keep" : undefined);
  }
});
it("rolls back verified files, queued uploads and metadata together on interruption", async () => {
  const { file, info } = await journal();
  const name = crypto.randomUUID(),
    db = await open(name);
  const ctrl = new AbortController();
  await expect(
    db.restoreBackup(file, info, {
      signal: ctrl.signal,
      progress: (n) => {
        if (n === 2) ctrl.abort();
      },
    }),
  ).rejects.toThrow();
  const add = IDBObjectStore.prototype.add;
  const fault = vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    if (this.name === "heads") this.transaction.abort();
    return add.call(this, value, key);
  });
  await expect(db.restoreBackup(file, info)).rejects.toThrow();
  fault.mockRestore();
  const raw = await openDB(name);
  for (const key of raw.objectStoreNames) expect(await raw.count(key)).toBe(0);
  raw.close();
  await db.restoreBackup(file, info);
});
it("requires new consent when an offline window reconnects across a restore", async () => {
  const { file, info } = await journal();
  const name = crypto.randomUUID(),
    target = await open(name),
    stale = await open(name);
  const id = crypto.randomUUID();
  const hello = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json({ id, version: 2 }));
  await target.restoreBackup(file, info);
  const legacy = await openDB(name);
  // The old client's bind() only checked for an occupied sync slot.
  const prior = await legacy.get("state", "sync");
  legacy.close();
  expect(!!prior && prior.hub !== id).toBe(true);
  await expect(
    syncJournal(stale, { address: "https://journal.example", token: "a".repeat(40) }),
  ).rejects.toThrow("restored");
  expect(hello).toHaveBeenCalledTimes(1);
  expect(await target.cursor()).toBeUndefined();
  await target.bind(id, await target.restored());
  await expect(stale.bind(id)).rejects.toThrow("restored");
  expect(await target.unsent()).toBe(info.revisions);
});

it("refuses a missing sibling even though every remaining revision has its parents", async () => {
  const name = crypto.randomUUID(),
    db = await open(name),
    raw = await openDB(name);
  const root = await db.send(text("Same afternoon"));
  const left = await db.send(text("Unmerged"), { parents: [root] });
  await db.send(text("Newest"), { parents: [root] });
  await raw.delete("events", left.id);
  await expect(db.backup()).rejects.toThrow(/history/);
  await raw.add("events", left);
  expect((await db.backup()).info.revisions).toBe(3);
  raw.close();
});

it("can retry a local read failure without enqueuing a download or persisting a storage probe", async () => {
  const { source, file, info } = await journal();
  const blocked = vi
    .spyOn(Blob.prototype, "arrayBuffer")
    .mockRejectedValue(new Error("Unavailable"));
  await expect(source.backup()).rejects.toThrow();
  blocked.mockRestore();
  expect(await source.missing()).toBe(0);
  expect((await source.backup()).info.files).toBe(info.files);
  const target = await open();
  const cut = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(() => {
    throw new DOMException("No space", "QuotaExceededError");
  });
  await expect(target.restoreBackup(file, info)).rejects.toThrow("No space");
  cut.mockRestore();
  expect(await target.count()).toBe(0);
  await target.restoreBackup(file, info);
});

it("rejects duplicate keys even if the manifest has a valid checksum and the same length", async () => {
  const source = await open(),
    target = await open();
  const marker = "a useful memory";
  await source.send(text(marker));
  const { file } = await source.backup();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const n = Number.parseInt(String.fromCharCode(...bytes.slice(124, 135)), 8);
  const manifest = bytes.slice(512, 512 + n);
  const orig = new TextDecoder().decode(manifest);
  const replace = orig.replace('"' + marker + '"', '"a","text":"b"   ');
  expect(replace.length).toBe(orig.length);
  const other = new TextEncoder().encode(replace);
  bytes.set(other, 512);
  bytes.set(new TextEncoder().encode(await sha(other.buffer)), 1024 + Math.ceil(n / 512) * 512);
  await expect(target.inspectBackup(new Blob([bytes]))).rejects.toThrow("complete");
});
