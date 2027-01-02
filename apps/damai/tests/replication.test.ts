import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  changeText,
  mergeEntries,
  newAsset,
  newNote,
  renameEntry,
  sha,
  trashEntry,
  validateEntry,
} from "../src/vault/records";
import { Vault } from "../src/vault/store";
import { exchange, Sync } from "../src/vault/sync";
import type { Changes, Entry } from "../src/vault/types";

const pair = { origin: "https://hub.invalid", token: "test".repeat(8) };
const open = new Set<Vault>();

afterEach(() => {
  vi.unstubAllGlobals();
  for (const vault of open) vault.close();
  open.clear();
});

async function restart(vault: Vault) {
  open.delete(vault);
  vault.close();
  const next = await Vault.open(vault.key);
  open.add(next);
  return next;
}

async function sync(vault: Vault) {
  return exchange(vault, (await vault.binding())!.generation, pair, new AbortController().signal);
}

async function attachment() {
  const blob = new Blob([new Uint8Array([0, 254, 7, 0, 69])]);
  const digest = await sha(await blob.arrayBuffer());
  const asset = newAsset(
    "art.bin",
    { digest, size: blob.size, type: "application/octet-stream" },
    "a",
    1,
  );
  return { blob, digest, asset };
}

// The real Bun/SQLite routes have separate integration tests. This transport
// can suspend or drop a reply *after* the hub has committed the request.
class Hub {
  identity = { id: "one", label: "Synthetic" };
  rows = new Map<string, { seq: number; entry: Entry }>();
  blobs = new Map<string, Blob>();
  head = 0;
  requests: string[] = [];
  after?: (request: Request, reply: Response) => Promise<Response> | Response;

  constructor() {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const req = new Request(url, init);
      req.signal.throwIfAborted();
      expect(new URL(url).origin).toBe(pair.origin);
      expect(req.headers.get("Authorization")).toBe("Bearer " + pair.token);
      expect(req.headers.get("X-Damai")).toBe("1");
      expect(req.credentials).toBe("omit");
      expect(req.redirect).toBe("error");
      const path = url.slice(pair.origin.length);
      this.requests.push(req.method + " " + path);
      if (req.headers.get("X-Damai-Hub") !== this.identity.id)
        return Response.json({ error: "Hub identity changed." }, { status: 409 });
      const reply = await this.respond(path, req);
      return this.after ? this.after(req, reply) : reply;
    });
  }

  async device() {
    const vault = await Vault.open(crypto.randomUUID());
    open.add(vault);
    await vault.connect(this.identity, pair.origin);
    return vault;
  }

  async publish(entries: Entry[]) {
    const changed: Entry[] = [];
    for (const item of entries) {
      const entry = await validateEntry(item);
      if (entry.asset) expect(this.blobs.get(entry.asset.digest)?.size).toBe(entry.asset.size);
      const prior = this.rows.get(entry.id)?.entry;
      const merged = prior ? await mergeEntries(prior, entry) : entry;
      if (merged !== prior) changed.push(merged);
    }
    for (const entry of changed) this.rows.set(entry.id, { seq: ++this.head, entry });
  }

  private async respond(path: string, req: Request) {
    const cursor = /^\/api\/changes\?after=(\d+)$/.exec(path);
    if (req.method === "GET" && cursor) {
      const after = Number(cursor[1]);
      expect(after).toBeLessThanOrEqual(this.head);
      const rows = [...this.rows.values()]
        .filter((row) => row.seq > after)
        .sort((a, b) => a.seq - b.seq);
      const page: Changes = { items: [], cursor: after, more: false };
      let size = 0;
      for (const { entry, seq } of rows) {
        const bytes = Buffer.byteLength(JSON.stringify(entry));
        if (page.items.length === 100 || (size > 0 && size + bytes > 2 * 1024 * 1024)) break;
        page.items.push(entry);
        page.cursor = seq;
        size += bytes;
      }
      page.more = page.cursor < this.head;
      return Response.json(page);
    }
    if (req.method === "POST" && path === "/api/changes") {
      expect(req.headers.get("content-type")).toBe("application/json");
      const body = await req.text();
      if (Buffer.byteLength(body) > 32 * 1024 * 1024)
        return Response.json({ error: "Request too large." }, { status: 413 });
      const { items } = JSON.parse(body) as { items: Entry[] };
      expect(items.length).toBeGreaterThan(0);
      expect(items.length).toBeLessThanOrEqual(256);
      expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
      await this.publish(items);
      return Response.json({ ok: true });
    }
    const digest = /^\/api\/blob\/([a-f0-9]{64})$/.exec(path)?.[1];
    if (digest && req.method === "PUT") {
      const blob = await req.blob();
      expect(await sha(await blob.arrayBuffer())).toBe(digest);
      this.blobs.set(digest, blob);
      return Response.json({ ok: true });
    }
    if (digest && req.method === "GET" && this.blobs.has(digest))
      return new Response(this.blobs.get(digest), {
        headers: { "Content-Type": "application/octet-stream" },
      });
    throw Error("Unexpected " + req.method + " " + path);
  }
}

it("merges concurrent first edits and keeps a newer local edit made while the first POST is in flight", async () => {
  const hub = new Hub(),
    a = await hub.device(),
    b = await hub.device();
  const base = newNote("draft.md", "🌿 thé 茶", "base", 1);
  await hub.publish([base]);
  await Promise.all([sync(a), sync(b)]);
  const first = await changeText(a.entries.get(base.id)!, "A\n" + base.text, "a", 10);
  const last = await changeText(b.entries.get(base.id)!, base.text + "\nB", "b", 5);
  await a.commit([renameEntry(first, "folder/draft.md", "a", 11)]);
  await b.commit([trashEntry(last, true, "b", 6)]);
  // Freeze A's empty pull reply while B both edits and trashes the same note.
  hub.after = async (req, reply) => {
    expect(req.method).toBe("GET");
    hub.after = undefined;
    await sync(b);
    hub.after = async (req, reply) => {
      expect(req.method).toBe("POST");
      hub.after = undefined;
      await a.commit([await changeText(first, "2\n" + first.text, "a", 12)]);
      return reply;
    };
    return reply;
  };
  await sync(a);
  await sync(b);
  const expected = { text: "2\nA\n" + base.text + "\nB", path: "folder/draft.md", deleted: true };
  expect(hub.rows.get(base.id)?.entry).toMatchObject(expected);
  for (const device of [a, b]) {
    expect(device.entries.get(base.id)).toMatchObject(expected);
    expect(await device.count()).toBe(0);
    expect((await device.binding())?.cursor).toBe(hub.head);
  }
});

it("commits only complete pages, then resumes at the last verified cursor after a corrupt download", async () => {
  const hub = new Hub();
  let vault = await hub.device();
  const { asset, blob, digest } = await attachment();
  const alias = newAsset("art-copy.bin", asset.asset!, "b", 2);
  hub.blobs.set(digest, blob);
  const entries = Array.from({ length: 101 }, (_, i) => newNote(i + ".md", "base", "a", i));
  await hub.publish([...entries, asset, alias]);
  hub.after = (req, reply) =>
    req.url.endsWith(digest) ? new Response(new Uint8Array(blob.size)) : reply;
  await expect(sync(vault)).rejects.toThrow(/incomplete/i);
  vault = await restart(vault);
  expect((await vault.binding())?.cursor).toBe(100);
  expect(vault.entries.size).toBe(100);
  expect(await vault.has(digest)).toBe(false);
  hub.after = undefined;
  hub.requests.length = 0;
  await sync(vault);
  expect(hub.requests).toEqual(["GET /api/changes?after=100", "GET /api/blob/" + digest]);
  expect(vault.entries.size).toBe(103);
  expect(await (await vault.object(digest))!.arrayBuffer()).toEqual(await blob.arrayBuffer());
  expect(await vault.count()).toBe(0);
});

it("retries an unconfirmed upload and a lost POST reply across restarts without duplicating data", async () => {
  const hub = new Hub();
  let vault = await hub.device();
  const { asset, blob, digest } = await attachment();
  const note = newNote("cover.md", "![[art.bin]]", "a", 2);
  await vault.commit([asset, note], { files: new Map([[digest, blob]]) });
  hub.after = (req, reply) => (req.method === "PUT" ? Response.json({ ok: false }) : reply);
  await expect(sync(vault)).rejects.toThrow(/confirm/i);
  expect(hub.rows.size).toBe(0);
  expect(await vault.count()).toBe(2);
  vault = await restart(vault);
  hub.after = (req, reply) => {
    if (req.method === "POST") throw TypeError("Reply lost");
    return reply;
  };
  await expect(sync(vault)).rejects.toThrow("Reply lost");
  expect(hub.head).toBe(2);
  expect(await vault.count()).toBe(2);
  vault = await restart(vault);
  hub.after = undefined;
  await sync(vault);
  expect(await vault.count()).toBe(0);
  expect((await vault.binding())?.cursor).toBe(2);
  expect(hub.head).toBe(2);
  const fresh = await hub.device();
  await sync(fresh);
  expect(fresh.entries.get(note.id)).toEqual(note);
  expect(await (await fresh.object(digest))!.arrayBuffer()).toEqual(await blob.arrayBuffer());
});

it("refuses a replaced hub or wrong origin before sending pending notes", async () => {
  const hub = new Hub(),
    vault = await hub.device();
  await vault.commit([newNote("local.md", "Local only", "a", 1)]);
  const binding = (await vault.binding())!;
  await expect(
    exchange(
      vault,
      binding.generation,
      { origin: "https://other.invalid" },
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  expect(hub.requests).toEqual([]);
  hub.identity = { id: "replacement", label: "Synthetic" };
  await expect(sync(vault)).rejects.toMatchObject({ status: 409 });
  expect(hub.requests).toEqual(["GET /api/changes?after=0"]);
  expect(await vault.binding()).toEqual(binding);
  expect(await vault.count()).toBe(1);
});

it("stops before a note POST if another tab switches hubs during an attachment upload", async () => {
  const hub = new Hub(),
    vault = await hub.device();
  const other = await Vault.open(vault.key);
  open.add(other);
  const { asset, blob, digest } = await attachment();
  const note = newNote("local.md", "Local only", "a", 1);
  await vault.commit([asset, note], { files: new Map([[digest, blob]]) });
  hub.after = async (req, reply) => {
    if (req.method === "PUT") {
      const previous = (await other.binding())!;
      await other.connect({ id: "two", label: "New hub" }, pair.origin, previous.generation);
    }
    return reply;
  };
  await expect(sync(vault)).rejects.toThrow();
  expect((await other.binding())?.hub.id).toBe("two");
  expect(await other.count()).toBe(2);
  expect(hub.rows.size).toBe(0);
});

it("rejects settings changes from a stale tab without contacting its old hub", async () => {
  const hub = new Hub(),
    vault = await hub.device();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout: () => 0 }));
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("location", { origin: "https://editor.invalid" });
  vi.stubGlobal("sessionStorage", { getItem: () => pair.token });
  const client = new Sync(vault);
  try {
    await client.init();
    const other = await Vault.open(vault.key);
    open.add(other);
    await other.disconnect((await other.binding())!.generation);
    await expect(
      client.config({ version: 1, revision: 0, settings: { theme: "dark" } }),
    ).rejects.toMatchObject({ status: 409 });
    expect(hub.requests).toEqual([]);
  } finally {
    client.destroy();
  }
});

it("lets later pages sync while an oversized JSON entry stays pending", async () => {
  const hub = new Hub(),
    vault = await hub.device();
  // This is less than the 8 MiB import limit. JSON escapes each character
  // with six bytes, so it does not fit through the hub's 32 MiB POST limit.
  const large = newNote("oversized.md", "\u0001".repeat(6 * 1024 * 1024), "a", 1);
  const rest = Array.from({ length: 102 }, (_, i) => newNote(i + ".md", "small", "b", i));
  const all = [large, ...rest];
  all.forEach((entry, i) => {
    entry.id = "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
  });
  await vault.commit(all);
  await expect(sync(vault)).rejects.toThrow(/oversized\.md/);
  expect(hub.rows.size).toBe(rest.length);
  expect(hub.rows.has(large.id)).toBe(false);
  expect(await vault.count()).toBe(1);
  const reopened = await restart(vault);
  expect((await reopened.binding())?.cursor).toBe(hub.head);
  expect(reopened.entries.get(large.id)?.text.length).toBe(large.text.length);
});

it("uses confirmed digests for subsequent metadata changes, including after restart, only for that hub", async () => {
  const hub = new Hub(),
    a = await hub.device(),
    b = await hub.device();
  const { asset, blob, digest } = await attachment();
  await a.commit([asset], { files: new Map([[digest, blob]]) });
  hub.after = async (req, reply) => {
    if (req.method === "POST") {
      hub.after = undefined;
      // Before the next pull: only the POST receipt proves the hub has this file.
      await a.commit([renameEntry(asset, "moved.bin", "a", 2)]);
    }
    return reply;
  };
  await sync(a);
  await sync(b);
  const restarted = await restart(b);
  await restarted.commit([trashEntry(restarted.entries.get(asset.id)!, true, "b", 3)]);
  await sync(restarted);
  expect(hub.rows.get(asset.id)?.entry).toMatchObject({ path: "moved.bin", deleted: true });
  const uploads = (server: Hub) => server.requests.filter((r) => r === "PUT /api/blob/" + digest);
  expect(uploads(hub)).toHaveLength(1);

  const replacement = new Hub();
  replacement.identity.id = "two";
  await restarted.connect(
    replacement.identity,
    pair.origin,
    (await restarted.binding())!.generation,
  );
  await sync(restarted);
  expect(uploads(replacement)).toHaveLength(1);
  expect(replacement.rows.get(asset.id)?.entry.deleted).toBe(true);
});

it("aborts sibling transfers and stops taking new work when a download fails", async () => {
  const hub = new Hub(),
    vault = await hub.device();
  for (let i = 0; i < 7; i++) {
    const file = new Blob([String(i)]),
      digest = await sha(await file.arrayBuffer());
    hub.blobs.set(digest, file);
    await hub.publish([
      newAsset(i + ".bin", { digest, type: "application/octet-stream", size: file.size }, "a", i),
    ]);
  }
  let started = 0,
    cancelled = 0;
  hub.after = (req, reply) => {
    if (!req.url.includes("/api/blob/")) return reply;
    if (++started === 4) return Response.json({ error: "Unavailable" }, { status: 503 });
    return new Promise<Response>((_, reject) => {
      req.signal.addEventListener(
        "abort",
        () => {
          cancelled++;
          reject(req.signal.reason);
        },
        { once: true },
      );
    });
  };
  await expect(sync(vault)).rejects.toMatchObject({ status: 503 });
  expect([started, cancelled]).toEqual([4, 3]);
  expect((await vault.binding())?.cursor).toBe(0);
  expect(vault.entries.size).toBe(0);
  hub.after = undefined;
  await sync(vault);
  expect(vault.entries.size).toBe(7);
});

for (const seed of [9, 731, 5209]) {
  it(
    "reconciles three intermittently connected devices after retries and restarts, seed " + seed,
    async () => {
      let state = seed;
      function sample(n: number) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return Math.floor((state / 4294967296) * n);
      }
      const hub = new Hub();
      const original = newNote("start.md", "🪷", "seed", 1);
      await hub.publish([original]);
      const devices = await Promise.all([hub.device(), hub.device(), hub.device()]);
      for (const device of devices) await sync(device);
      // Use a unique code point per append. Its final position may depend on
      // CRDT peer IDs, but loss and duplication are detectable independently.
      const expected = [original.text];
      let moved = original,
        trashed = original;
      for (let step = 0; step < 72; step++) {
        const i = sample(devices.length),
          vault = devices[i],
          actor = "d" + i;
        const current = vault.entries.get(original.id)!;
        const action = sample(10),
          now = sample(500) + 1;
        if (action < 4) {
          const token = String.fromCodePoint(0x4e00 + step);
          expected.push(token);
          await vault.commit([await changeText(current, current.text + token, actor, now)]);
        } else if (action === 4) {
          const next = renameEntry(current, "moved/" + step + ".md", actor, now);
          await vault.commit([next]);
          if (
            next.nameAt.n > moved.nameAt.n ||
            (next.nameAt.n === moved.nameAt.n && actor > moved.nameAt.actor)
          )
            moved = next;
        } else if (action === 5) {
          const next = trashEntry(current, !current.deleted, actor, now);
          await vault.commit([next]);
          if (
            next.trashAt.n > trashed.trashAt.n ||
            (next.trashAt.n === trashed.trashAt.n && actor > trashed.trashAt.actor)
          )
            trashed = next;
        } else if (action === 6) {
          devices[i] = await restart(vault);
        } else if (action === 7 && (await vault.count())) {
          hub.after = (req, reply) => {
            if (req.method === "POST") throw TypeError("Offline");
            return reply;
          };
          await expect(sync(vault)).rejects.toThrow("Offline");
          hub.after = undefined;
        } else await sync(vault);
      }
      for (const device of devices) await sync(device);
      const head = hub.head;
      const merged = hub.rows.get(original.id)!.entry;
      expect(Array.from(merged.text).sort()).toEqual(expected.sort());
      expect(merged.path).toBe(moved.path);
      expect(merged.deleted).toBe(trashed.deleted);
      for (const device of devices) {
        await sync(device);
        expect(device.entries.get(original.id)).toMatchObject({
          text: merged.text,
          path: merged.path,
          deleted: merged.deleted,
        });
        expect((await device.binding())?.cursor).toBe(head);
        expect(await device.count()).toBe(0);
      }
      expect(hub.head).toBe(head);
    },
  );
}

it("follows other windows pairing, unpairing and moving to another hosted account", async () => {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout: () => 0 }));
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("sessionStorage", { removeItem: () => {} });
  const a = await Vault.open(crypto.randomUUID()),
    b = await Vault.open(a.key);
  open.add(a);
  open.add(b);
  const client = new Sync(a);
  try {
    await client.init();
    const attach = (userId: string) =>
      b.connect({ id: userId, label: userId, hosted: { userId, slug: "demo" } }, pair.origin);
    const one = await attach("first");
    await vi.waitFor(() =>
      expect(client.snapshot()).toMatchObject({ phase: "locked", binding: one }),
    );
    await b.disconnect(one.generation);
    await vi.waitFor(() => expect(client.snapshot()).toEqual({ phase: "private" }));
    const next = await attach("second");
    await vi.waitFor(() =>
      expect(client.snapshot()).toMatchObject({ phase: "locked", binding: next }),
    );
  } finally {
    client.destroy();
  }
});
