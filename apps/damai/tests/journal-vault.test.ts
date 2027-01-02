import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { Journal, pack, packMarkdown, DraftChanged } from "../src/journal/store";
import { JournalVault } from "../src/journal/vault";
import { createEvent } from "../src/journal/model";
import { documentKey } from "../src/journal/drafts";
import { Vault } from "../src/vault/store";
import { newNote } from "../src/vault/records";
import type { VaultBackend, VaultFile } from "../src/vault/backend";

const handles: { close(): void }[] = [];
function keep<T extends { close(): void }>(handle: T) {
  handles.push(handle);
  return handle;
}
afterEach(() => {
  handles.splice(0).forEach((h) => h.close());
  vi.restoreAllMocks();
});
async function snapshot(name: string) {
  const db = await openDB(name);
  try {
    const stores = [...db.objectStoreNames];
    const tx = db.transaction(stores);
    return {
      version: db.version,
      stores: await Promise.all(
        stores.map(async (name) => {
          const store = tx.objectStore(name);
          const [keys, rows] = await Promise.all([store.getAllKeys(), store.getAll()]);
          return [
            name,
            keys,
            await Promise.all(
              rows.map(async (value) => {
                if (value instanceof Blob)
                  return [value.type, new Uint8Array(await value.arrayBuffer())];
                return value instanceof ArrayBuffer ? new Uint8Array(value) : value;
              }),
            ),
          ];
        }),
      ),
    };
  } finally {
    db.close();
  }
}

it("mounts existing entries, private drafts and the sync queue without rewriting any store", async () => {
  const name = crypto.randomUUID();
  const original = await Journal.open(name);
  const source = "\uFEFFOld 🌊\r\nsecond\rfinal\n";
  const file = await packMarkdown(source);
  const a = await original.send(
    { kind: "document", file: file.ref, title: "Itinerary", text: "Old" },
    { files: [file] },
  );
  const voice = await pack(new Blob(["sound"], { type: "audio/ogg" }));
  await original.send(
    { kind: "voice", file: voice.ref, duration: 230, peaks: [10], text: "A recording" },
    { files: [voice] },
  );
  await original.send(
    { kind: "text", text: "Reply" },
    { reply: { message: a.message, revision: a.id } },
  );
  await original.saveDraft({
    id: documentKey(a),
    base: a.id,
    token: crypto.randomUUID(),
    title: "secret",
    text: "unfinished",
    updatedAt: 1,
  });
  original.close();
  const before = await snapshot(name);
  const vault = keep(await JournalVault.open(name));
  const files = await vault.list();
  expect(files.filter((f) => f.kind === "document")).toHaveLength(1);
  expect(JSON.stringify(files)).not.toContain("unfinished");
  for (const f of files) {
    const blob = await vault.read(f);
    if (f.kind === "document")
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new TextEncoder().encode(source));
    if (f.kind === "attachment") expect(await blob.text()).toBe("sound");
    if (f.kind === "day") expect(await blob.text()).not.toContain("unfinished");
  }
  expect(await snapshot(name)).toEqual(before);
});

it("preserves stale bases, exact quotes, duplicate names and unobserved tips across a resolution", async () => {
  const name = crypto.randomUUID(),
    a = keep(await JournalVault.open(name)),
    b = keep(await JournalVault.open(name));
  const root = await (await a.prepareDocument("Plan", "initial", []))();
  const [old] = await a.list("Documents");
  const edited = await (await b.prepareDocument("Plan", "revised", [root]))();
  const renamed = await (await a.prepareDocument("Map", "initial", [root]))();
  const third = await (await b.prepareDocument("Plan", "parallel", [root]))();
  const quote = { message: root.message, revision: root.id };
  await b.journal.send({ kind: "text", text: "hello" }, { reply: quote });
  const merge = await (await a.prepareDocument("Map", "revised", [edited, renamed]))();
  await (
    await a.prepareDocument("Map", "other", [])
  )();
  const docs = await b.list("Documents");
  expect(new Set(docs.map((f) => f.path)).size).toBe(2);
  expect(docs.find((f) => f.id === old.id)?.path).not.toBe(old.path);
  expect(await (await b.read(old)).text()).toBe("initial");
  const history = await b.history(old.id);
  expect(history?.rows).toHaveLength(5);
  expect(history?.tips.map((e) => e.id)).toEqual([merge.id, third.id]);
  expect((await a.journal.quotation(quote))?.event).toEqual(root);
  const raw = keep(await openDB(name));
  expect(await raw.count("files")).toBe(4);
});

it("rolls back all checkpoint writes if another editor owns the draft", async () => {
  const name = crypto.randomUUID(),
    vault = keep(await JournalVault.open(name));
  const draft = { id: documentKey(), token: crypto.randomUUID(), text: "mine", updatedAt: 1 };
  await vault.journal.saveDraft(draft);
  const save = await vault.prepareDocument("Title", "mine", []);
  await vault.journal.saveDraft(
    { ...draft, token: crypto.randomUUID(), text: "theirs" },
    { token: draft.token },
  );
  const before = await snapshot(name);
  const change = vi.fn(),
    stop = vault.subscribe(change);
  await expect(save(draft, true)).rejects.toBeInstanceOf(DraftChanged);
  expect(await snapshot(name)).toEqual(before);
  expect(change).not.toHaveBeenCalled();
  await save(draft, false);
  expect(change).toHaveBeenCalledTimes(1);
  stop();
  await vault.journal.send({ kind: "text", text: "later" });
  expect(change).toHaveBeenCalledTimes(1);
  expect((await vault.journal.draft(draft.id))?.text).toBe("theirs");
});

it("enumerates heads in batches without reading bodies, includes offset boundaries and supports cancellation", async () => {
  const name = crypto.randomUUID(),
    vault = keep(await JournalVault.open(name));
  const raw = keep(await openDB(name));
  const tx = raw.transaction("heads", "readwrite");
  const start = Date.UTC(2024, 1, 29);
  for (let i = 0; i < 518; i++) {
    const event = createEvent({ kind: "text", text: "row-" + i + "." }, crypto.randomUUID(), [], {
      at: i === 0 ? start - 14 * 3600000 : i === 1 ? start + 38 * 3600000 - 1 : start,
      offset: i === 0 ? 840 : i === 1 ? -840 : i === 2 ? -60 : 0,
    });
    void tx.store.put({ event, count: 1, tips: [event.id] }, event.message);
  }
  await tx.done;
  const load = vi.spyOn(vault.journal, "object");
  const days = await vault.list("Daily");
  expect(days.map((f) => f.title)).toEqual(["2024-02-29", "2024-02-28"]);
  const leap = await (await vault.read(days[0])).text();
  expect(leap.match(/row-\d+\./g)).toHaveLength(517);
  expect(leap).toContain("row-0.");
  expect(leap).toContain("row-1.");
  expect(leap).not.toContain("row-2.");
  expect(load).not.toHaveBeenCalled();
  const cancel = new AbortController();
  cancel.abort();
  await expect(vault.list(undefined, cancel.signal)).rejects.toMatchObject({ name: "AbortError" });
});

it("a missing original stays missing, never silently replaced by a preview or empty download", async () => {
  const name = crypto.randomUUID(),
    vault = keep(await JournalVault.open(name));
  const photo = await pack(new Blob(["photo"], { type: "image/png" }));
  const preview = await pack(new Blob(["small"], { type: "image/png" }));
  const item = { file: photo.ref, preview: preview.ref, name: "original.png", height: 2, width: 3 };
  await vault.journal.send(
    { kind: "photos", photos: [item, item], text: "" },
    { files: [photo, preview] },
  );
  const [file, ...others] = await vault.list("Attachments");
  expect(others).toEqual([]);
  const raw = keep(await openDB(name));
  await raw.delete("files", photo.ref.digest);
  await expect(vault.read(file)).rejects.toThrow(/original/);
  expect(await raw.getKey("missing", photo.ref.digest)).toBe(photo.ref.digest);
  const change = vi.fn();
  vault.subscribe(change);
  await vault.journal.download(photo.ref, photo.blob);
  expect(change).not.toHaveBeenCalled();
  expect(await (await vault.read(file)).text()).toBe("photo");
});

it("one consumer can read both providers while Notes and Journal keep separate namespaces", async () => {
  async function readFiles<F extends VaultFile>(provider: VaultBackend<F>) {
    const files = await provider.list();
    return Promise.all(files.map(async (f) => (await provider.read(f)).text()));
  }
  const journal = keep(await JournalVault.open(crypto.randomUUID()));
  const notes = keep(await Vault.open(crypto.randomUUID()));
  await (
    await journal.prepareDocument("Private", "private", [])
  )();
  await notes.commit([newNote("Plans/Private.md", "work", notes.actor)]);
  expect(await readFiles(notes)).toEqual(["work"]);
  expect(await readFiles(journal)).toContain("private");
  expect(await notes.list("plans")).toHaveLength(1);
  expect(await notes.list("plan")).toHaveLength(0);
});
