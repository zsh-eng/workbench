import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { openHistory } from "../src/vault/history";
import { historyIndex, type HistoryResponse } from "../src/vault/history-index";
import {
  changeText,
  mergeEntries,
  newNote,
  openNote,
  renameEntry,
  validateEntry,
} from "../src/vault/records";
import { examples } from "../src/vault/sample";
import { Vault } from "../src/vault/store";
import type { Entry } from "../src/vault/types";

const opened: { close(): void }[] = [];
function track<T extends { close(): void }>(handle: T): T {
  opened.push(handle);
  return handle;
}
afterEach(() => {
  for (const item of opened.splice(0).reverse()) item.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Simulate an older client, including a save after a contemporary client.
async function legacy(base: Entry, body: string, timestamp?: number) {
  const { doc, text, close } = await openNote(base);
  try {
    text.update(body);
    doc.commit({ timestamp });
    return {
      ...base,
      text: body,
      editedAt: { n: base.editedAt.n + 1, actor: "legacy" },
      snapshot: Buffer.from(doc.export({ mode: "snapshot" })).toString("base64"),
    };
  } finally {
    close();
  }
}

it("keeps exact edit dates and unknown legacy dates across renames, rollback and reverts", async () => {
  const original = newNote("Field", "雪🙂", "actor", 1_400);
  const first = await legacy(original, "雪🙂A");
  const second = await changeText(first, "雪🙂B", "actor", 6_002);
  const third = await legacy(second, "雪🙂C");
  const fourth = await changeText(third, original.text, "actor", 5_008);
  const current = await validateEntry(renameEntry(fourth, "Renamed.md", "actor", 10_000));
  const snapshot = structuredClone(current);
  const index = track(await historyIndex(current));
  const { rows, read } = index;
  expect(rows.map((row) => row.at)).toEqual([1400, undefined, 6002, undefined, 5008]);
  expect(rows.map((row) => row.magnitude)).toEqual([2, 1, 2, 2, 1]);
  expect(rows.map((row) => row.source)).toEqual(["loro", "loro", "loro", "loro", "current"]);
  expect(rows.every((row) => !("text" in row))).toBe(true);
  expect([3, 0, 2, 1, 4].map((i) => read(rows[i].key))).toEqual(
    [third, original, second, first, current].map((e) => e.text),
  );
  expect(current).toEqual(snapshot);
  const reopened = track(await historyIndex(current));
  expect(reopened.rows).toEqual(rows);
  expect(() => read("unknown")).toThrow(/unavailable/);
  await expect(historyIndex({ ...current, text: "disagrees" })).rejects.toThrow(/disagree/);
});

it("accepts a recorded native time without assigning it to later untimed saves", async () => {
  const note = newNote("Field", "a", "a", 1000);
  const dated = await legacy(note, "ab", 8);
  const undated = await legacy(dated, "abc");
  const index = track(await historyIndex(undated));
  expect(index.rows.map((row) => row.at)).toEqual([1000, 8000, undefined]);
});

it("recognizes an initially blank note, including the previous untimed format", async () => {
  const empty = newNote("Blank", "", "a", 1);
  for (const first of [await changeText(empty, "First", "a", 2), await legacy(empty, "First")]) {
    const index = track(await historyIndex(first));
    expect(index.rows.map((row) => index.read(row.key))).toEqual(["", "First"]);
    expect(index.rows[0].at).toBe(empty.createdAt);
  }
});

it("uses actual branch tips and the observed merge, independently of sync order", async () => {
  const root = newNote("Field", "center", "a", 1);
  const l = await changeText(root, "L-center", "left", 2);
  const r = await changeText(root, "center-R", "right", 3);
  const ll = await changeText(l, "LL-center", "left", 4);
  const rr = await changeText(r, "center-RR", "right", 5);
  const merged = await mergeEntries(ll, rr);
  const reverse = await mergeEntries(rr, ll);
  const newer = await changeText(merged, "published", "a", 6);
  const index = track(await historyIndex(newer));
  expect(index.rows.map((row) => index.read(row.key))).toEqual(
    [root, l, r, ll, rr, merged, newer].map((e) => e.text),
  );
  expect(index.rows.at(-2)?.at).toBeUndefined();
  const other = track(await historyIndex(reverse));
  expect(other.rows.at(-1)?.source).toBe("current");
  expect(other.rows.map((row) => row.key)).toEqual(index.rows.slice(0, -1).map((row) => row.key));
  const a = await changeText(root, "cent", "a", 2);
  const b = await changeText(root, "cent", "b", 3);
  const same = track(await historyIndex(await mergeEntries(a, b)));
  expect(same.rows.map((row) => same.read(row.key))).toEqual(["center", "cent"]);
  expect(same.rows.at(-1)?.source).toBe("current");
});

it("keeps unrecorded intermediate merges in local recovery only", async () => {
  const vault = track(await Vault.open(crypto.randomUUID()));
  const root = newNote("Field", "center", "a", 1);
  const a = await changeText(root, "L-center", "left", 2);
  const b = await changeText(root, "center-R", "right", 3);
  const c = await changeText(root, "cen/T/ter", "third", 4);
  const transient = await mergeEntries(a, b);
  await vault.commit([transient]);
  const [current] = await vault.commit([c], { origin: "pull" });
  const index = track(await historyIndex(current));
  expect(index.rows.map((row) => index.read(row.key))).toEqual(
    [root, a, b, c, current].map((e) => e.text),
  );
  expect((await vault.history(root.id)).map((v) => v.text)).toEqual([transient.text]);
});

it("bounds a long log at the most recent complete versions", async () => {
  const note = newNote("Long", "", "a", 1);
  const { doc, text, close } = await openNote(note);
  let entry: Entry;
  try {
    for (let i = 1; i <= 560; i++) {
      doc.setPeerId(i);
      text.insert(text.length, "x");
      doc.commit();
    }
    entry = {
      ...note,
      text: text.toString(),
      snapshot: Buffer.from(doc.export({ mode: "snapshot" })).toString("base64"),
    };
  } finally {
    close();
  }
  const index = track(await historyIndex(entry));
  expect(index.limited).toBe(true);
  expect(index.rows).toHaveLength(512);
  expect(index.read(index.rows[0].key)).toBe("x".repeat(49));
  expect(index.read(index.rows.at(-1)!.key)).toBe(entry.text);
});

it("streams local recovery when the worker is unavailable, never writing or collecting all bodies", async () => {
  vi.stubGlobal("Worker", undefined);
  const vault = track(await Vault.open(crypto.randomUUID()));
  const first = newNote("note", "one", vault.actor);
  const other = newNote("another", "private", vault.actor);
  await vault.commit([first, other]);
  const [second] = await vault.commit([
    await changeText(first, "two", vault.actor),
    await changeText(other, "more", vault.actor),
  ]);
  const [current] = await vault.commit([await changeText(second, "three", vault.actor)], {
    restore: () => true,
  });
  const all = vi.spyOn(vault, "history");
  const read = vi.spyOn(vault, "historyAt");
  const writes = vi.spyOn(vault, "commit");
  const session = track(await openHistory(vault, current));
  expect(session.limited).toBe(true);
  expect(session.rows.map((r) => r.source)).toEqual(["local", "local", "current"]);
  expect(session.rows.at(-1)?.at).toBeUndefined();
  const before = read.mock.calls.length;
  expect(await session.read(session.rows[1].key)).toBe("two");
  expect(session.peek(session.rows[1].key)).toBe("two");
  expect(await session.read(session.rows[1].key)).toBe("two");
  expect(read).toHaveBeenCalledTimes(before + 1);
  expect(await session.read(session.rows[0].key)).toBe("one");
  expect(await session.read(session.rows[2].key)).toBe("three");
  expect(read.mock.calls.every(([id]) => id === first.id)).toBe(true);
  expect(all).not.toHaveBeenCalled();
  expect(writes).not.toHaveBeenCalled();
  expect(vault.entries.get(current.id)).toBe(current);
  session.close();
  await expect(session.read(session.rows[0].key)).rejects.toMatchObject({ name: "AbortError" });
});

it("keeps undated illustrative drafts confined to the untouched opening note in Fieldwork", async () => {
  const vault = track(await Vault.open("sample"));
  const [path, body] = examples[0];
  const note = newNote(path, body, vault.actor);
  const session = track(await openHistory(vault, note));
  const drafts = session.rows.slice(0, -1);
  expect(drafts.length).toBeGreaterThan(5);
  expect(drafts.every((row) => row.source === "sample" && row.at === undefined)).toBe(true);
  const bodies = await Promise.all(session.rows.map((row) => session.read(row.key)));
  expect(new Set(bodies).size).toBe(bodies.length);
  expect(bodies.at(-1)).toBe(body);
  expect(bodies.some((text) => text.includes("undefined"))).toBe(false);
  expect(vault.entries.size).toBe(0);
  const differentVault = track(await Vault.open(crypto.randomUUID()));
  const edited = await changeText(await changeText(note, "changed", "a"), body, "a");
  for (const [owner, entry] of [
    [differentVault, note],
    [vault, edited],
    [vault, { ...note, text: "personal" }],
  ] as const) {
    expect(track(await openHistory(owner, entry)).rows.some((row) => row.source === "sample")).toBe(
      false,
    );
  }
});

it("coalesces rapid seeks and stops an opening or running worker on cancellation", async () => {
  class Thread {
    static active: Thread;
    postMessage = vi.fn();
    terminate = vi.fn();
    onmessage!: (event: { data: HistoryResponse }) => void;
    constructor() {
      Thread.active = this;
    }
  }
  vi.stubGlobal("Worker", Thread);
  const vault = track(await Vault.open(crypto.randomUUID()));
  const note = await changeText(newNote("Note", "old", "a"), "latest", "a");
  const start = new AbortController();
  const opening = openHistory(vault, note, start.signal);
  start.abort();
  await expect(opening).rejects.toMatchObject({ name: "AbortError" });
  expect(Thread.active.terminate).toHaveBeenCalledOnce();

  const active = new AbortController();
  const ready = openHistory(vault, note, active.signal);
  const thread = Thread.active;
  const index = track(await historyIndex(note));
  thread.onmessage({ data: { rows: index.rows, limited: false } });
  const session = track(await ready);
  const key = session.rows[0].key;
  const first = session.read(key);
  const obsolete = session.read(key);
  const last = session.read(key);
  await expect(obsolete).rejects.toMatchObject({ name: "AbortError" });
  expect(thread.postMessage).toHaveBeenCalledTimes(2);
  thread.onmessage({ data: { text: index.read(key) } });
  expect(await first).toBe("old");
  expect(session.peek(key)).toBe("old");
  expect(thread.postMessage).toHaveBeenCalledTimes(3);
  active.abort();
  expect(session.peek(key)).toBeUndefined();
  await expect(last).rejects.toMatchObject({ name: "AbortError" });
  expect(thread.terminate).toHaveBeenCalledOnce();
});

it("retains a bounded scrub window including blank versions and discards it on exit", async () => {
  vi.stubGlobal("Worker", undefined);
  const vault = track(await Vault.open(crypto.randomUUID()));
  const note = newNote("Note", "current", vault.actor);
  const times = Array.from({ length: 18 }, (_, i) => i + 1);
  vi.spyOn(vault, "historyTimes").mockResolvedValue(times);
  vi.spyOn(vault, "historyAt").mockImplementation(async (id, at) => ({
    id,
    at,
    text:
      at === 1
        ? ""
        : at === 17
          ? "x".repeat(512 * 1024)
          : at === 18
            ? "y".repeat(512 * 1024 + 1)
            : String(at),
  }));
  const session = track(await openHistory(vault, note));
  for (let i = 1; i <= 12; i++) await session.read("local:" + i);
  expect(session.peek("local:1")).toBe("");
  await session.read("local:13");
  expect(session.peek("local:2")).toBeUndefined();
  expect(session.peek("local:1")).toBe("");
  await session.read("local:17");
  expect(session.peek("local:13")).toBeUndefined();
  expect(session.peek("local:17")).toHaveLength(512 * 1024);
  await session.read("local:18");
  expect(session.peek("local:18")).toBeUndefined();
  session.close();
  expect(session.peek("local:17")).toBeUndefined();
});
