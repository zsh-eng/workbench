import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { newVaultKey, reviewHosted, encodeChange, foldChanges } from "../src/vault/hosted";
import { newNote, changeText, renameEntry, newAsset, sha, trashEntry } from "../src/vault/records";
import { Vault } from "../src/vault/store";
import { mergeFolderText } from "../src/vault/folder-merge";

const api = "https://workbench.invalid";
const signal = new AbortController().signal;
type Packet = { id: string; data: string };
const open = new Set<Vault>();
afterEach(() => {
  vi.unstubAllGlobals();
  for (const v of open) v.close();
  open.clear();
});

class Stream {
  id = crypto.randomUUID();
  check?: string;
  data: Packet[] = [];
  blobs = new Map<string, ArrayBuffer>();
  changes: string[] = [];
  putBytes = 0;
  lose = false;
  window = 4;
  mutate?: () => Promise<void>;
  constructor() {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const r = new Request(url, init);
      expect(r.credentials).toBe("include");
      expect(r.redirect).toBe("error");
      const p = new URL(url);
      if (p.pathname === "/api/me")
        return Response.json({ userId: "one", user: { id: "one", email: "test@example.invalid" } });
      const path = p.pathname.slice("/api/damai/notes/".length);
      if (path === "hub")
        return Response.json({
          head: this.data.length,
          id: this.id,
          key: this.check,
          userId: "one",
        });
      if (r.headers.get("X-Damai-Hub") !== this.id) return new Response(null, { status: 409 });
      if (path === "key") {
        this.check ??= (await r.json()).data;
        return Response.json({ data: this.check });
      }
      if (path.startsWith("blob/")) {
        if (r.method === "GET") return new Response(this.blobs.get(path));
        const bytes = await r.arrayBuffer();
        this.putBytes += bytes.byteLength;
        expect("blob/" + (await sha(bytes))).toBe(path);
        this.blobs.set(path, bytes);
        return Response.json({ ok: true });
      }
      expect(path).toBe("changes");
      this.changes.push(r.method);
      if (r.method === "GET") {
        const n = Number(p.searchParams.get("after"));
        const items = this.data.slice(n, n + this.window);
        return Response.json({
          items,
          cursor: n + items.length,
          more: n + items.length < this.data.length,
        });
      }
      const { items } = await r.json();
      for (const item of items as Packet[]) {
        const existing = this.data.find((a) => a.id === item.id);
        if (existing) expect(item).toEqual(existing);
        else this.data.push(item);
      }
      const pending = this.mutate;
      this.mutate = undefined;
      await pending?.();
      if (this.lose) {
        this.lose = false;
        throw Error("reply lost");
      }
      return Response.json({ ok: true, head: this.data.length });
    });
  }
}
async function device(key: string, store = crypto.randomUUID()) {
  const { hub, remote } = await reviewHosted(api, "notes", key, signal);
  await remote.initialize(signal);
  const vault = await Vault.open(store);
  open.add(vault);
  const previous = await vault.binding();
  const binding = await vault.connect(hub, api, previous?.generation);
  return {
    vault,
    store,
    pass: () => remote.exchange(vault, binding.generation, signal),
    close: () => {
      vault.close();
      open.delete(vault);
    },
  };
}
it("replays ciphertext across a crash, pins a key, and rejects corrupted pages and account changes", async () => {
  const server = new Stream(),
    key = newVaultKey();
  const first = await device(key);
  const entry = newNote("Sensitive title.md", "private text", "mac");
  await first.vault.commit([entry]);
  server.lose = true;
  await expect(first.pass()).rejects.toThrow("reply lost");
  expect(await first.vault.count()).toBe(1);
  first.close();
  const b = await device(key, first.store);
  await b.pass();
  expect(server.data.length).toBe(1);
  expect(await b.vault.count()).toBe(0);
  expect(JSON.stringify(server.data)).not.toContain(entry.path);
  expect(JSON.stringify(await b.vault.binding())).not.toContain(key);
  await expect(device(newVaultKey())).rejects.toThrow("Wrong vault key");
  const next = await device(key);
  const original = server.data[0];
  server.data[0] = { ...original, id: "changed" };
  await expect(next.pass()).rejects.toThrow("damaged");
  expect((await next.vault.binding())?.cursor).toBe(0);
  server.data[0] = original;
  await next.pass();
  expect(next.vault.entries.get(entry.id)?.text).toBe(entry.text);
  server.id = crypto.randomUUID();
  await expect(b.pass()).rejects.toThrow("account");
});
it("handles encrypted large notes, attachments, incoming edits, rename and trash while uploading", async () => {
  const server = new Stream(),
    key = newVaultKey(),
    a = await device(key),
    b = await device(key);
  const bytes = new Uint8Array(8 * 1024 * 1024 + 3);
  bytes[bytes.length - 1] = 57;
  const digest = await sha(bytes.buffer);
  const asset = newAsset(
    "A.bin",
    { size: bytes.length, digest, type: "application/octet-stream" },
    "mac",
  );
  const note = await changeText(newNote("Large.md", "", "a"), "a".repeat(200000), "a");
  await a.vault.commit([note, asset], { files: new Map([[digest, new Blob([bytes])]]) });
  server.mutate = async () => {
    await a.vault.commit([await changeText(note, note.text + "!", "a")]);
  };
  await a.pass();
  expect(server.blobs.size).toBe(3);
  expect(server.data.at(-1)!.data.length).toBeLessThan(1800);
  const [k, v] = server.blobs.entries().next().value!;
  server.blobs.set(k, new ArrayBuffer(1));
  await expect(b.pass()).rejects.toThrow("chunk");
  expect(b.vault.live()).toHaveLength(0);
  server.blobs.set(k, v);
  await b.pass();
  expect(b.vault.entries.get(note.id)?.text).toBe(note.text + "!");
  expect(await sha(await (await b.vault.object(digest))!.arrayBuffer())).toBe(digest);
  await a.vault.commit([renameEntry(a.vault.entries.get(note.id)!, "Renamed.md", "a")]);
  await a.pass();
  await a.vault.commit([trashEntry(a.vault.entries.get(note.id)!, true, "a")]);
  await a.pass();
  await b.pass();
  expect(b.vault.entries.get(note.id)).toMatchObject({
    path: "Renamed.md",
    deleted: true,
    text: note.text + "!",
  });
});
function seeded(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
}
it("fuzzes non-overlapping three-way merges and refuses competing replacements", () => {
  const rand = seeded(444);
  for (let i = 0; i < 3000; i++) {
    const lines = Array.from({ length: 2 + rand(38) }, (_, n) => n + " 水 🍵");
    const a = rand(lines.length),
      b = rand(lines.length);
    const replace = (...indices: number[]) =>
      lines.map((s, j) => (indices.includes(j) ? "☆" + s : s)).join("\n");
    expect(mergeFolderText(replace(), replace(a), replace(b))).toBe(replace(a, b));
    expect(mergeFolderText(replace(), replace(a), replace(a).replace("☆", "!"))).toBeUndefined();
  }
  expect(mergeFolderText("", "A", "B")).toBeUndefined();
  expect(mergeFolderText("a\na\n", "a\n", "b\na\n")).toBeUndefined();
  expect(mergeFolderText("a\na\n", "b\na\n", "a\n")).toBeUndefined();
});
const count = Number(process.env.DAMAI_HOSTED_CASES ?? 10);
const start = Number(process.env.DAMAI_HOSTED_SEED ?? 1);
it("converges after seeded offline edits, lost responses, encrypted page splits and restarts", async () => {
  for (let seed = start; seed < start + count; seed++) {
    try {
      const rand = seeded(seed),
        server = new Stream(),
        key = newVaultKey();
      const writers = await Promise.all([device(key), device(key), device(key)]);
      const source = newNote("Note.md", "", "first");
      await writers[0].vault.commit([source]);
      for (const writer of writers) await writer.pass();
      const expected: string[] = [];
      for (let step = 0; step < 45; step++) {
        const who = rand(writers.length);
        const writer = writers[who],
          v = writer.vault;
        const entry = v.entries.get(source.id)!;
        const tag = "[" + step + "☆]";
        expected.push(tag);
        await v.commit([
          await changeText(entry, entry.text + tag, v.actor, step + 500, [
            [
              entry.text.length,
              entry.text.length,
              entry.text.length,
              entry.text.length + tag.length,
            ],
          ]),
        ]);
        if (rand(4) === 0) continue;
        server.window = 1 + rand(6);
        server.lose = rand(4) === 0;
        try {
          await writer.pass();
        } catch (e) {
          if (!(e instanceof Error && e.message === "reply lost")) throw e;
        }
        if (rand(5) === 0) {
          writer.close();
          writers[who] = await device(key, writer.store);
        }
      }
      server.lose = false;
      for (const writer of [...writers, ...writers]) await writer.pass();
      writers.push(await device(key));
      await writers.at(-1)!.pass();
      const texts = writers.map((w) => w.vault.entries.get(source.id)!.text);
      expect(new Set(texts).size).toBe(1);
      expect(texts[0].length).toBe(expected.join("").length);
      for (const token of expected) expect(texts[0]).toContain(token);
      for (const writer of writers) writer.close();
    } catch (cause) {
      throw Error("Replay with DAMAI_HOSTED_SEED=" + seed + " DAMAI_HOSTED_CASES=1", { cause });
    }
  }
}, 180000);

it("retains previous-page dependencies across a concurrent snapshot followed by a delta", async () => {
  const source = newNote("X.md", "start", "me");
  const a = await changeText(source, "A start", "a");
  const b = await changeText(source, "start B", "b");
  const c = await changeText(a, "AA start", "a");
  const first = await encodeChange(a);
  const next = await encodeChange(c, first.version);
  const branch = await encodeChange(b);
  const merged = await foldChanges([branch.content, next.content], a);
  expect(merged.text).toBe("AA start B");
  await expect(foldChanges([branch.content, next.content])).rejects.toThrow(
    "Incomplete note update",
  );
});
it("checkpoints a large-note prefix before a corrupt later chunk and resumes at that boundary", async () => {
  const server = new Stream(),
    key = newVaultKey(),
    a = await device(key),
    b = await device(key);
  await a.vault.commit(
    ["A", "B"].map((name) => newNote(name + ".md", name.repeat(4 * 1024 * 1024), "mac")),
  );
  await a.pass();
  const [hash, data] = [...server.blobs].at(-1)!;
  server.blobs.set(hash, new ArrayBuffer(1));
  await expect(b.pass()).rejects.toThrow("chunk");
  expect((await b.vault.binding())?.cursor).toBe(1);
  expect(b.vault.live()).toHaveLength(1);
  server.blobs.set(hash, data);
  await b.pass();
  expect(b.vault.live()).toHaveLength(2);
}, 20000);

it("reuses verified encrypted chunks across renames but never across vault generations", async () => {
  const server = new Stream(),
    key = newVaultKey(),
    a = await device(key),
    b = await device(key);
  const bytes = new Uint8Array(1024 * 1024);
  const digest = await sha(bytes.buffer);
  const asset = newAsset(
    "before.bin",
    { size: bytes.length, digest, type: "application/octet-stream" },
    "desk",
  );
  await a.vault.commit([asset], { files: new Map([[digest, new Blob([bytes])]]) });
  await a.pass();
  await b.pass();
  expect(server.putBytes).toBe(bytes.length + 28);
  for (const [device, path] of [
    [a, "middle.bin"],
    [b, "after.bin"],
  ] as const) {
    await device.pass();
    await device.vault.commit([
      renameEntry(device.vault.entries.get(asset.id)!, path, device.vault.actor),
    ]);
    await device.pass();
  }
  expect(server.putBytes).toBe(bytes.length + 28);
  // A reader starting from the rename alone must have a self-contained manifest.
  server.data.splice(0, 2);
  const c = await device(key);
  await c.pass();
  expect(c.vault.entries.get(asset.id)?.path).toBe("after.bin");
  expect(await sha(await (await c.vault.object(digest))!.arrayBuffer())).toBe(digest);
  await c.vault.disconnect((await c.vault.binding())!.generation);
  c.close();
  const fresh = new Stream();
  const rebound = await device(newVaultKey(), c.store);
  await rebound.pass();
  expect(fresh.putBytes).toBe(bytes.length + 28);
  expect([...fresh.blobs.keys()]).not.toEqual([...server.blobs.keys()]);
});

it("keeps a corrupted asset out of the log without starving other notes", async () => {
  const server = new Stream(),
    key = newVaultKey(),
    a = await device(key);
  const valid = new Blob(["safe"]),
    digest = await sha(await valid.arrayBuffer());
  const asset = newAsset("bad.bin", { size: 4, digest, type: "application/octet-stream" }, "local");
  const notes = Array.from({ length: 80 }, (_, i) => newNote(i + ".md", "ok", "local"));
  asset.id = "00000000-0000-4000-8000-000000000001";
  await a.vault.commit([asset, ...notes], { files: new Map([[digest, valid]]) });
  await a.vault.cacheObject(digest, new Blob(["oops"]));
  await expect(a.pass()).rejects.toThrow("bad.bin");
  expect(server.data.length).toBe(notes.length);
  expect(server.blobs.size).toBe(0);
  expect(await a.vault.count()).toBe(1);
  await a.vault.cacheObject(digest, valid);
  await a.pass();
  const reader = await device(key);
  await reader.pass();
  expect(await (await reader.vault.object(digest))!.text()).toBe("safe");
  expect(reader.vault.live().length).toBe(81);
});

it("sends a warm edit in one push and one authoritative pull, going cold after a lost reply", async () => {
  const server = new Stream(),
    writer = await device(newVaultKey());
  const entry = newNote("one.md", "first", "a");
  await writer.vault.commit([entry]);
  await writer.pass();
  expect(server.changes.splice(0)).toEqual(["GET", "POST", "GET"]);
  await writer.vault.commit([await changeText(entry, "warm", "a")]);
  await writer.pass();
  expect(server.changes.splice(0)).toEqual(["POST", "GET"]);
  await writer.vault.commit([newNote("two.md", "next", "a")]);
  server.lose = true;
  await expect(writer.pass()).rejects.toThrow("reply lost");
  expect(server.changes.splice(0)).toEqual(["POST"]);
  await writer.pass();
  expect(server.changes[0]).toBe("GET");
  expect((await writer.vault.binding())?.cursor).toBe(server.data.length);
});
