import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { Documents } from "../src/editor/documents";
import { direct, type Writer } from "../src/editor/writer";
import { changeText, newNote, trashEntry } from "../src/vault/records";
import { Vault } from "../src/vault/store";

const opened: Vault[] = [];
const sessions: Documents[] = [];
afterEach(async () => {
  for (const docs of sessions.splice(0)) await docs.close();
  for (const vault of opened.splice(0)) vault.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function open(key: string = crypto.randomUUID()) {
  const vault = await Vault.open(key);
  opened.push(vault);
  return vault;
}

function session(vault: Vault, writer: Writer = direct) {
  const docs = new Documents(
    vault,
    (error) => {
      throw error;
    },
    writer,
  );
  sessions.push(docs);
  return docs;
}

async function review(writer?: Writer) {
  vi.stubGlobal("BroadcastChannel", undefined);
  const vault = await open();
  const a = newNote("note.md", "A", vault.actor);
  await vault.commit([a]);
  const [b] = await vault.commit([await changeText(a, "B", vault.actor)]);
  const docs = session(vault, writer);
  const buffer = docs.get(b);
  const history = () => vault.history(b.id).then((entries) => entries.map((v) => v.text));
  const [version] = await history();
  expect(version).toBe("A");
  return { vault, docs, buffer, b, version, history };
}

it("rejects a second tab’s edit before its invalidation arrives and keeps C intact", async () => {
  const { vault, docs, buffer, b, version, history } = await review();
  const other = await open(vault.key);
  await other.commit([await changeText(b, "C", other.actor)]);
  expect(buffer.doc.toString()).toBe("B");
  await expect(docs.restoreVersion(b, version)).rejects.toThrow(/changed/);
  expect(buffer.doc.toString()).toBe("C");
  expect((await open(vault.key)).entries.get(b.id)?.text).toBe("C");
  expect(await history()).toEqual(["A"]);
  expect(await vault.drafts()).toEqual([]);
});

it("refuses a deleted target and leaves its trash copy unchanged", async () => {
  const { vault, docs, b, version } = await review();
  const [deleted] = await vault.commit([trashEntry(b, true, "other")], { origin: "pull" });
  for (const target of [b, deleted]) {
    await expect(docs.restoreVersion(target, version)).rejects.toThrow(/changed/);
  }
  expect(vault.entries.get(b.id)).toMatchObject({ deleted: true, text: "B" });
});

it("leaves the current local draft untouched, including typing during restore preparation", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { vault, docs, buffer, b, version } = await review(async (draft) => {
    if (draft.text === "A") buffer.replace("C");
    return direct(draft);
  });
  await expect(docs.restoreVersion(b, version)).rejects.toThrow(/changed/);
  await expect(docs.restoreVersion(b, version)).rejects.toThrow(/changed/);
  expect(buffer.doc.toString()).toBe("C");
  expect(await vault.drafts()).toMatchObject([{ text: "C" }]);
  await docs.flush();
  expect(vault.entries.get(b.id)?.text).toBe("C");
});

it("honors a second tab’s pending journal before it advances the note revision", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { vault, docs, b, version } = await review();
  const other = session(await open(vault.key));
  other.get(b).replace("C");
  await expect(docs.restoreVersion(b, version)).rejects.toThrow(/changed/);
  expect(vault.entries.get(b.id)?.text).toBe("B");
  await other.flush();
  await vault.refresh();
  expect(vault.entries.get(b.id)?.text).toBe("C");
});

it("keeps each immediate pre-restore version for restore and Undo at the same timestamp", async () => {
  vi.spyOn(Date, "now").mockReturnValue(10_000);
  const { vault, docs, buffer, b, version, history } = await review();
  const restored = await docs.restoreVersion(b, version);
  expect(buffer.doc.toString()).toBe("A");
  expect(await history()).toEqual(["A", "B"]);
  await docs.restoreVersion(restored, b.text);
  expect(buffer.doc.toString()).toBe("B");
  expect(await history()).toEqual(["A", "B", "A"]);
  expect((await open(vault.key)).entries.get(b.id)?.text).toBe("B");
});

it("rolls back history and leaves the editor unchanged if storing the restored note fails", async () => {
  const { vault, docs, buffer, b, version, history } = await review();
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (this: IDBObjectStore) {
    expect(this.name).toBe("entries");
    throw new DOMException("No space left", "QuotaExceededError");
  });
  await expect(docs.restoreVersion(b, version)).rejects.toThrow(/No space left/);
  expect(buffer.doc.toString()).toBe("B");
  expect(await history()).toEqual(["A"]);
  expect((await open(vault.key)).entries.get(b.id)?.text).toBe("B");
  expect(await vault.drafts()).toEqual([]);
});
