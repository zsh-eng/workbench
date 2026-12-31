import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vite-plus/test";
import { changeText, newAsset, newNote, sha } from "../src/vault/records";
import { Vault } from "../src/vault/store";
import { exchange } from "../src/vault/sync";
import type { Changes, Entry, Hub } from "../src/vault/types";

// Vitest runs in Node. Drive the real Bun SQLite store over a pipe, without a
// listener or timers. Each request can be stopped on either side of its commit.
const program = `
  import { HubStore } from "./scripts/hub-db";
  let stores = [];
  for await (const line of console) {
    if (!line) continue; // Bun also yields an empty line at EOF.
    const [side, op, arg] = JSON.parse(line);
    const hub = stores[side];
    let result;
    try {
      if (op === "open") {
        stores.forEach(h => h.close());
        stores = [0, 1].map(i => new HubStore(process.env.DAMAI_TRANSPORT_HOME + "/" + arg + "-" + i));
        result = stores.map(h => h.hub);
      } else if (op === "changes") result = hub.changes(arg);
      else if (op === "merge") await hub.merge(arg);
      else if (op === "put") hub.putBlob(arg[0], Uint8Array.from(arg[1]));
      else if (op === "get") result = Array.from(hub.blob(arg));
      else throw Error(op);
      console.log(JSON.stringify({result}));
    } catch (error) { console.log(JSON.stringify({error:String(error)})); }
  }
  stores.forEach(h => h.close());
`;
function sqlite() {
  const home = mkdtempSync(join(tmpdir(), "damai-transport-"));
  const child = spawn("bun", ["-e", program], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, DAMAI_TRANSPORT_HOME: home },
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const done = once(child, "exit");
  let errors = "";
  child.stderr.on("data", (data) => (errors += data.toString()));
  return {
    async call<T = void>(op: string, arg: unknown, side = 0): Promise<T> {
      child.stdin.write(JSON.stringify([side, op, arg]) + "\n");
      const line = await lines.next();
      if (line.done) throw Error("Hub exited. " + errors);
      const { result, error } = JSON.parse(line.value);
      if (error) throw Error(error);
      return result;
    },
    async close() {
      child.stdin.end();
      try {
        expect((await done)[0], errors).toBe(0);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  };
}
let db: ReturnType<typeof sqlite>;
beforeAll(() => {
  db = sqlite();
});
afterAll(() => db.close());
afterEach(() => {
  vi.unstubAllGlobals();
});

// A full pass covers every stage and outcome. Repeat passes vary file bytes,
// queue order and whether a second writer advances the head behind a reply.
const stages = ["pull", "download", "upload", "post", "catchup"];
const outcomes = ["drop", "lost", "corrupt", "disconnect", "switch", "delayed"];
const start = Number(process.env.DAMAI_TRANSPORT_SEED ?? 0);
const runs =
  process.env.DAMAI_TRANSPORT_SEED === undefined
    ? Number(process.env.DAMAI_TRANSPORT_CASES ?? stages.length * outcomes.length)
    : 1;
if (
  !Number.isInteger(start) ||
  start < 0 ||
  start > 0xffffffff ||
  !Number.isInteger(runs) ||
  runs < 1 ||
  runs > 4096
)
  throw Error("Invalid Damai transport seed or case count");

function contents(entries: Entry[]) {
  return entries
    .toSorted((a, b) => a.id.localeCompare(b.id))
    .map(({ id, path, text, asset, deleted }) => [id, path, text, asset?.digest, deleted]);
}
const pair = { origin: "https://hub.invalid" };
const sync = (vault: Vault, generation: string) =>
  exchange(vault, generation, pair, new AbortController().signal);

for (let seed = start; seed < start + runs; seed++) {
  const cut = stages[seed % stages.length];
  const fault = outcomes[Math.floor(seed / stages.length) % outcomes.length];
  it("transport " + seed + " " + cut + " " + fault, async () => {
    let state = Math.imul(seed, 0x9e3779b1);
    const byte = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) >>> 16) & 255;
    const advance = byte() < 128;
    const swap = byte() < 128;
    const trace = [cut, fault];
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("BroadcastChannel", undefined);
    const vaults = new Set<Vault>();
    async function open(name = "local") {
      const vault = await Vault.open(name);
      vaults.add(vault);
      return vault;
    }
    const close = () => {
      for (const vault of vaults) vault.close();
      vaults.clear();
    };
    try {
      const hubs = await db.call<Hub[]>("open", seed);
      let side = 0;
      const page = (after = 0) => db.call<Changes>("changes", after, side);
      const files = new Map<string, Uint8Array<ArrayBuffer>>();
      async function asset(name: string, tag: number) {
        const bytes = Uint8Array.of(tag, byte(), byte(), 0, 255);
        const digest = await sha(bytes.buffer);
        files.set(digest, bytes);
        return newAsset(
          name + ".bin",
          { digest, size: bytes.length, type: "application/octet-stream" },
          name,
          1,
        );
      }
      const id = (n: number) => "00000000-0000-4000-8000-00000000000" + n;
      const remote = newNote("remote.md", "remote", "remote", 1);
      const incoming = await asset("remote", 1);
      remote.id = id(3);
      incoming.id = id(4);
      const digest = incoming.asset!.digest;
      await db.call("put", [digest, [...files.get(digest)!]]);
      await db.call("merge", [remote, incoming]);
      const local = newNote("local.md", "local", "local", 1);
      const outgoing = await asset("local", 2);
      // IndexedDB enumerates the outbox in ID order.
      local.id = id(swap ? 1 : 2);
      outgoing.id = id(swap ? 2 : 1);
      const latest = await changeText(local, "late 水 " + seed, "tab", 2);
      const newest = advance ? await changeText(remote, "later " + seed, "other", 2) : remote;
      const vault = await open();
      const initial = await vault.connect(hubs[0], pair.origin);
      const key = outgoing.asset!.digest;
      await vault.commit([local, outgoing], {
        files: new Map([[key, new Blob([files.get(key)!])]]),
      });
      const tab = await open();
      let fired = false;
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        const request = new Request(url, init);
        expect(request.headers.get("X-Damai-Hub")).toBe(hubs[side].id);
        const { pathname, searchParams } = new URL(url);
        const after = Number(searchParams.get("after"));
        const file = pathname.startsWith("/api/blob/");
        const reading = request.method === "GET";
        const stage = file
          ? reading
            ? "download"
            : "upload"
          : !reading
            ? "post"
            : after
              ? "catchup"
              : "pull";
        trace.push(side + "/" + stage + "@" + after);
        const inject = !fired && stage === cut;
        if (inject) {
          fired = true;
          // A second tab saves after the original request took its snapshot.
          await tab.commit([latest]);
          if (fault === "drop") throw Error("Dropped request");
        }
        const id = pathname.slice("/api/blob/".length);
        let reply: Response;
        if (stage === "download")
          reply = new Response(Uint8Array.from(await db.call<number[]>("get", id, side)));
        else if (stage === "pull" || stage === "catchup") reply = Response.json(await page(after));
        else {
          if (stage === "post") await db.call("merge", (await request.json()).items, side);
          else await db.call("put", [id, [...new Uint8Array(await request.arrayBuffer())]], side);
          reply = Response.json({ ok: true });
        }
        if (!inject) return reply;
        if (advance) await db.call("merge", [newest]);
        if (fault === "lost") throw Error("Lost reply");
        if (fault === "disconnect") await tab.disconnect(initial.generation);
        if (fault === "switch") await tab.connect(hubs[1], pair.origin, initial.generation);
        if (fault === "corrupt") {
          if (stage === "download") return new Response(new Uint8Array(files.get(id)!.length));
          if (stage === "pull" || stage === "catchup")
            return Response.json({ ...(await reply.json()), cursor: after });
          return Response.json({ ok: false });
        }
        return reply;
      });

      const first = sync(vault, initial.generation);
      const success = fault === "delayed";
      if (success) await first;
      else
        await expect(first).rejects.toThrow(
          /Dropped request|Lost reply|connection changed|Invalid hub cursor|Incomplete file|did not confirm/,
        );
      expect(fired).toBe(true);
      close();
      // Restart both sides before checking what was actually acknowledged.
      expect(await db.call<Hub[]>("open", seed)).toEqual(hubs);
      const restarted = await open();
      const binding = await restarted.binding();
      const pulled = success || (cut !== "pull" && cut !== "download");
      const switched = fault === "switch";
      const sent = success || cut === "catchup" || (cut === "post" && fault !== "drop");
      const resent = success && (cut === "upload" || cut === "post");
      const moved = advance && fault !== "drop";
      const head = 2 + (sent ? 2 : 0) + Number(resent) + Number(moved);
      const saved = await page();
      expect(saved.cursor).toBe(head);
      const durable = [moved ? newest : remote, incoming];
      if (sent) durable.push(success && cut !== "catchup" ? latest : local, outgoing);
      expect(contents(saved.items)).toEqual(contents(durable));
      expect(restarted.entries.get(local.id)?.text).toBe(latest.text);
      expect(restarted.entries.has(incoming.id)).toBe(pulled);
      expect(restarted.entries.has(remote.id)).toBe(pulled);
      if (fault === "disconnect") expect(binding).toBeUndefined();
      else if (switched) {
        expect(binding).toMatchObject({ hub: hubs[1], cursor: 0 });
        expect((await restarted.queued(binding!.generation)).every((r) => !r.uploaded)).toBe(true);
      } else {
        const cursor = success ? head - Number(moved && cut === "catchup") : pulled ? 2 : 0;
        expect(binding).toMatchObject({ ...initial, cursor });
      }
      const pending = cut === "catchup" ? 1 : success ? 0 : 2;
      expect(await restarted.count()).toBe(switched && pulled ? 4 : pending);

      side = Number(switched);
      const current = binding ?? (await restarted.connect(hubs[side], pair.origin));
      await sync(restarted, current.generation);
      const expected = [latest, outgoing];
      if (!switched || pulled) expected.push(switched || !moved ? remote : newest, incoming);
      const final = await page();
      expect(contents(final.items)).toEqual(contents(expected));
      const fresh = await open("fresh");
      await sync(fresh, (await fresh.connect(hubs[side], pair.origin)).generation);
      for (const replica of [restarted, fresh]) {
        expect(await replica.count()).toBe(0);
        expect((await replica.binding())!.cursor).toBe(final.cursor);
        expect(contents(replica.live())).toEqual(contents(expected));
        for (const { asset } of expected)
          if (asset)
            expect(
              new Uint8Array(await (await replica.object(asset.digest))!.arrayBuffer()),
            ).toEqual(files.get(asset.digest));
      }
      await sync(restarted, current.generation);
      expect((await page()).cursor).toBe(final.cursor);
    } catch (error) {
      throw Error("DAMAI_TRANSPORT_SEED=" + seed + " " + trace.join(" "), { cause: error });
    } finally {
      close();
    }
  });
}
