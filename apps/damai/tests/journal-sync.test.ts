import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { backup, DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";
import { InvalidAttachment, Journal, pack } from "../src/journal/store";
import { syncJournal } from "../src/journal/sync";

const origin = "https://journal.example";
const uuid = (i: number) => "00000000-0000-4000-8000-" + i.toString(16).padStart(12, "0");
const note = (text: string) => ({ kind: "text" as const, text });
const realFetch = globalThis.fetch;

async function hub(copy?: string) {
  const home = mkdtempSync(join(tmpdir(), "journal-client-"));
  if (copy) {
    const source = new DatabaseSync(join(copy, "journal.sqlite"), { readOnly: true });
    const target = join(home, "journal.sqlite");
    try {
      await backup(source, target);
      chmodSync(target, 0o600);
    } finally {
      source.close();
    }
  }
  const token = randomBytes(32).toString("hex");
  const tokenFile = join(home, "pairing");
  writeFileSync(tokenFile, token, { mode: 0o600 });
  const program =
    'import {serveJournal} from "./scripts/journal-hub"; const hub=serveJournal(JSON.parse(process.env.JOURNAL_FIXTURE)); console.log(JSON.stringify({url:hub.url,id:hub.id})); process.once("SIGTERM",()=>void hub.stop())';
  const child = spawn("bun", ["-e", program], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: {
      ...process.env,
      JOURNAL_FIXTURE: JSON.stringify({ home, tokenFile, allowedOrigins: [origin], port: 0 }),
    },
  });
  const exit = once(child, "exit");
  let log = "";
  child.stderr.on("data", (chunk) => {
    log += chunk;
  });
  onTestFinished(async () => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
    try {
      child.kill("SIGTERM");
      expect((await exit)[0], log).toBe(0);
    } finally {
      clearTimeout(timer);
      rmSync(home, { recursive: true, force: true });
    }
  });
  const { url, id } = await Promise.race([
    once(child.stdout, "data").then(([line]) => JSON.parse(line.toString())),
    exit.then(() => {
      throw Error("Journal hub exited. " + log);
    }),
  ]);
  return { home, pair: { token, address: url as string }, id: id as string };
}

const stores: Journal[] = [];
async function open(key: string) {
  const journal = await Journal.open(key);
  stores.push(journal);
  return journal;
}
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("BroadcastChannel", undefined);
});
afterEach(() => {
  for (const db of stores.splice(0)) db.close();
  vi.unstubAllGlobals();
});

it("keeps replies and their audio local until the hub supports them", async () => {
  const { pair, id } = await hub();
  const writer = await open("writer");
  const reader = await open("reader");
  let legacy = true;
  const requests: string[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const { pathname } = new URL(url);
    requests.push(init.method + " " + pathname);
    if (legacy && pathname === "/api/journal") return Response.json({ id, version: 2 });
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    return realFetch(url, { ...init, headers });
  });
  const original = await writer.send(note("Before"));
  const seen = await writer.send(note("After"), { parents: [original] });
  await syncJournal(writer, pair);
  expect(await writer.pending()).toEqual([]);
  const reply = { message: original.id, revision: seen.id };
  const audio = await pack(new Blob(["voice"]), "audio/mp4");
  const sent = await writer.send(
    { kind: "voice", text: "", duration: 400, file: audio.ref, peaks: [] },
    { files: [audio], reply },
  );
  const edited = await writer.send(note("Edited"), { parents: [sent] });
  requests.length = 0;
  await expect(syncJournal(writer, pair)).rejects.toThrow(/Update the journal hub/);
  expect(requests).toEqual(["GET /api/journal", "GET /api/journal/changes"]);
  expect(await writer.pending()).toEqual([sent, edited]);

  legacy = false;
  await syncJournal(writer, pair);
  expect(await writer.pending()).toEqual([]);
  legacy = true;
  await expect(syncJournal(reader, pair)).rejects.toThrow(/Update the journal hub/);
  expect(await reader.event(sent.id)).toBeUndefined();
  legacy = false;
  await syncJournal(reader, pair);
  expect(await reader.versions(sent.id)).toEqual([edited, sent]);
  expect((await reader.event(edited.id))?.reply).toEqual(reply);
});

it("finishes v1 history and downloads while holding a reply for a hub upgrade", async () => {
  const source = await open("source");
  const reader = await open("reader");
  const file = await pack(new Blob(["Old notes"]), "text/markdown");
  const older = await source.send(
    { kind: "document", title: "Notes", text: "", file: file.ref },
    { files: [file] },
  );
  const latest = await source.send(note("Newer"));
  const id = uuid(1);
  const history = "2:" + "a".repeat(32);
  const partial = { hub: id, history, after: 2, before: 2 };
  await reader.receive(await reader.bind(id), [latest], partial);
  const audio = await pack(new Blob(["Local reply"]), "audio/mp4");
  const reply = await reader.send(
    { kind: "voice", text: "", duration: 200, file: audio.ref, peaks: [] },
    { files: [audio], reply: { message: latest.message, revision: latest.id } },
  );

  const pair = { address: origin, token: "x".repeat(40) };
  let fault = "history";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(init.method).toBe("GET");
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/api/journal") return Response.json({ id, version: 2 });
    if (pathname.endsWith(file.ref.digest)) return new Response(file.blob);
    expect(pathname).toBe("/api/journal/changes");
    if (searchParams.has("after"))
      return Response.json({ history, events: [], low: 0, high: 0, more: false });
    expect(searchParams.get("before")).toBe("2");
    const row = fault ? { ...older, v: 2 } : older; // Invalid v2 event without a reply.
    return Response.json({
      history: fault === "history" ? "0" : history,
      events: [row],
      low: 1,
      high: 1,
      more: false,
    });
  });
  await expect(syncJournal(reader, pair)).rejects.toThrow(/history cannot be verified/);
  fault = "invalid";
  await expect(syncJournal(reader, pair)).rejects.toThrow(/Invalid journal revision/);
  expect(await reader.cursor()).toEqual(partial);
  fault = "";
  await expect(syncJournal(reader, pair)).rejects.toThrow(/Update the journal hub/);
  expect((await reader.cursor())?.before).toBeUndefined();
  expect(await reader.markdown(older)).toBe("Old notes");
  expect(await reader.missing()).toBe(0);
  expect(await reader.pending()).toEqual([reply]);
});

it("resumes two offline journals against SQLite through a lost receipt, partial backfill and damaged preview", async () => {
  const { pair, id } = await hub();
  const writer = await open("writer");
  let phone = await open("phone");
  const seen: string[] = [];
  let failure = "";
  const progress = vi.fn();
  // A browser supplies Origin. Node fetch needs it added at the network boundary.
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams, origin: destination } = new URL(url);
    expect(destination).toBe(pair.address);
    expect(init).toMatchObject({
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer " + pair.token);
    expect(headers.get("X-Damai")).toBe("1");
    expect(headers.get("X-Damai-Hub")).toBe(pathname === "/api/journal" ? null : id);
    headers.set("Origin", origin);
    seen.push(init.method + " " + pathname);
    if (failure === "backfill" && searchParams.has("before")) throw Error("Lost connection");
    const response = await realFetch(url, { ...init, headers });
    if (failure === "ack" && init.method === "POST") {
      expect(await response.json()).toMatchObject({
        ok: true,
        history: expect.stringMatching(/^57:/),
      });
      throw Error("Reply lost");
    }
    if (failure === "preview" && pathname.endsWith(preview.ref.digest)) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      bytes[0] ^= 1;
      return new Response(bytes);
    }
    return response;
  });
  const when = { at: 1700000000000, offset: 480 };
  for (let n = 1; n <= 52; n++) await writer.send(note("Day " + n), { id: uuid(n), when });
  const full = "# 海\n\n" + "🏄🏽‍♀️ and é\n".repeat(5000);
  const markdown = await pack(new Blob([full]), "text/markdown");
  const doc = await writer.send(
    { kind: "document", text: "海", title: "Shore", file: markdown.ref },
    { files: [markdown], id: uuid(53), when },
  );
  const photo = await pack(new Blob(["original"]), "image/jpeg");
  const preview = await pack(new Blob(["tiny"]), "image/webp");
  const body = {
    kind: "photos" as const,
    text: "Walk",
    photos: [{ name: "shore.jpg", width: 100, height: 70, file: photo.ref, preview: preview.ref }],
  };
  const album = await writer.send(body, { files: [photo, preview], id: uuid(54), when });
  await writer.send({ ...body, text: "Walk home" }, { parents: [album], id: uuid(55), when });
  await syncJournal(writer, pair);
  expect(seen.filter((s) => s.startsWith("PUT "))).toHaveLength(3);

  failure = "backfill";
  await expect(syncJournal(phone, pair, undefined, progress)).rejects.toThrow("Lost connection");
  expect(progress).toHaveBeenCalled();
  expect(await phone.cursor()).toEqual({
    hub: id,
    after: 55,
    before: 8,
    history: expect.stringMatching(/^55:/),
  });
  expect(await phone.missing()).toBe(3);
  expect(await phone.count()).toBe(47);
  phone.close();
  phone = await open("phone");
  const root = (await phone.event(uuid(50)))!;
  const left = await writer.send(note("Desk"), { parents: [root], id: uuid(56), when });
  const right = await phone.send(note("Train"), { parents: [root], id: uuid(57), when });
  failure = "";
  await syncJournal(writer, pair);
  failure = "ack";
  await expect(syncJournal(phone, pair)).rejects.toThrow("Reply lost");
  expect(await phone.unsent()).toBe(1);
  phone.close();
  phone = await open("phone");
  seen.length = 0;
  failure = "preview";
  await expect(syncJournal(phone, pair)).rejects.toThrow(/attachment check/);
  expect(await phone.object(preview.ref)).toBeUndefined();
  expect(await phone.unsent()).toBe(0);
  expect(await phone.count()).toBe(54);

  expect(await phone.missing()).toBe(1);
  expect(await phone.markdown(doc)).toBe(full);
  expect(seen.indexOf("GET /api/journal/objects/" + preview.ref.digest)).toBeLessThan(
    seen.indexOf("GET /api/journal/objects/" + photo.ref.digest),
  );
  seen.length = 0;
  failure = "";
  await syncJournal(phone, pair);
  expect(seen.filter((path) => path.startsWith("GET /api/journal/objects/"))).toEqual([
    "GET /api/journal/objects/" + preview.ref.digest,
  ]);
  await syncJournal(writer, pair);
  for (const db of [writer, phone]) {
    expect(await db.cursor()).toEqual({
      hub: id,
      after: 57,
      before: undefined,
      history: expect.stringMatching(/^57:/),
    });
    expect(await db.versions(root.message)).toEqual([right, left, root]);
    expect((await db.head(root.message))?.tips).toEqual([left.id, right.id]);
    expect(await db.markdown(doc)).toBe(full);
    expect(await (await db.object(photo.ref))?.text()).toBe("original");
    expect(await db.missing()).toBe(0);
  }
});

it("replicates healthy branches and history past a corrupt SQLite photo, retrying only held edits after repair", async () => {
  const { pair, home } = await hub();
  const writer = await open("desk");
  let phone = await open("phone");
  const preview = await pack(new Blob(["preview"]), "image/jpeg");
  const photo = await pack(new Blob(["original"]), "image/jpeg");
  const path = join(home, "objects", photo.ref.digest);
  const requests: string[] = [];
  let stopBeforeHistory = true,
    damaged = false,
    added = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    if (stopBeforeHistory && new URL(url).searchParams.has("before")) throw Error("Disconnect");
    if (url.endsWith(photo.ref.digest)) requests.push(init.method!);
    const response = await realFetch(url, { ...init, headers });
    if (damaged && init.method === "POST" && !added) {
      added = true;
      // A root inserted during this receipt sorts before every held edit.
      const late = await phone.send(note("During upload"), { id: uuid(99) });
      await phone.send(note("Later edit"), { id: uuid(350), parents: [late] });
    }
    return response;
  });

  const old = await pack(new Blob(["Old 🌊"]), "text/markdown");
  const doc = await writer.send(
    { kind: "document", text: "", title: "Before", file: old.ref },
    { files: [old], id: uuid(1) },
  );
  for (let i = 2; i <= 54; i++) await writer.send(note("Entry " + i), { id: uuid(i) });
  await syncJournal(writer, pair);

  const body = {
    kind: "photos" as const,
    text: "Trip",
    photos: [{ file: photo.ref, preview: preview.ref, width: 1, height: 1, name: "Day" }],
  };
  const album = await phone.send(body, { files: [photo, preview], id: uuid(100) });
  const other = await phone.send(note("Evening"), { id: uuid(101) });
  await expect(syncJournal(phone, pair)).rejects.toThrow("Disconnect");
  expect(await phone.unsent()).toBe(0);
  expect(await phone.event(doc.id)).toBeUndefined();
  stopBeforeHistory = false;
  damaged = true;
  writeFileSync(path, "damaged");
  const held = [];
  for (let i = 0; i < 66; i++)
    held.push(
      await phone.send({ ...body, text: "Caption " + i }, { parents: [album], id: uuid(200 + i) }),
    );
  const healthy = await phone.send(note("Late evening"), { parents: [other], id: uuid(300) });
  const sibling = await phone.send(note("Removed image"), { parents: [album], id: uuid(301) });
  const merge = await phone.send(note("Merge"), { parents: [held[0], sibling], id: uuid(302) });
  const child = await phone.send(note("Later"), { parents: [merge], id: uuid(303) });
  held.push(merge, child);
  for (let i = 0; i < 2; i++) {
    requests.length = 0;
    await expect(syncJournal(phone, pair)).rejects.toThrow(/HTTP 422/);
    expect(requests).toEqual(["HEAD"]);
    expect(readFileSync(path, "utf8")).toBe("damaged");
    expect(await phone.pending(100)).toEqual(held);
    expect((await phone.cursor())?.before).toBeUndefined();
    expect(await phone.markdown(doc)).toBe("Old 🌊");
    phone.close();
    phone = await open("phone");
  }
  expect(added).toBe(true);
  damaged = false;
  // Only the owner repairs the original. A retry can now verify and adopt it.
  writeFileSync(path, "original");
  requests.length = 0;
  await syncJournal(phone, pair);
  expect(requests).toEqual(["HEAD"]);
  expect(await phone.unsent()).toBe(0);
  await syncJournal(writer, pair);
  expect(await writer.event(healthy.id)).toEqual(healthy);
  expect((await writer.event(uuid(99)))?.body).toEqual(note("During upload"));
  expect((await writer.event(uuid(350)))?.parents).toEqual([uuid(99)]);
  expect(await writer.versions(album.id)).toEqual(await phone.versions(album.id));
});

it.each(["pull", "ack"])(
  "detects an SQLite fork after %s and a client restart even with the identical last event",
  async (phase) => {
    const main = await hub();
    let client = await open("phone");
    let interrupt = false;
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("Origin", origin);
      const route = new URL(url).pathname;
      calls.push(route);
      if (interrupt && route.endsWith("/changes") && calls.includes("/api/journal/events"))
        throw Error("Stopped before the next pull");
      return realFetch(url, { ...init, headers });
    });
    await client.send(note("Shared"), { id: uuid(1) });
    await syncJournal(client, main.pair);
    const fork = await hub(main.home);
    expect(fork.id).toBe(main.id);
    const author = phase === "ack" ? client : await open("desk");
    const original = await author.send(note("Original"), { id: uuid(2) });
    const last = await author.send(note("Replayed"), { id: uuid(3) });
    calls.length = 0;
    if (phase === "ack") {
      interrupt = true;
      await expect(syncJournal(client, main.pair)).rejects.toThrow("Stopped before");
      interrupt = false;
    } else {
      await syncJournal(author, main.pair);
      await syncJournal(client, main.pair);
    }
    const saved = await client.cursor();
    expect(saved).toMatchObject({
      after: phase === "ack" ? 1 : 3,
      history: expect.stringMatching(/^3:/),
    });
    expect(await client.unsent()).toBe(0);
    // The restored hub reuses both sequence numbers. Even comparing the
    // entire final event cannot reveal the different preceding entry.
    const other = { ...original, body: note("Different") };
    const forged = await realFetch(fork.pair.address + "/api/journal/events", {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + fork.pair.token,
        "Content-Type": "application/json",
        "X-Damai": "1",
        "X-Damai-Hub": main.id,
        "X-Damai-History": "0",
      },
      body: JSON.stringify({ events: [other, last] }),
    });
    expect(forged.status).toBe(200);
    const reply = await forged.json();
    expect(reply.history).toMatch(/^3:/);
    expect(reply.history).not.toBe(saved!.history);

    client.close();
    client = await open("phone");
    const privateEntry = await client.send(note("Only for original"), { id: uuid(4) });
    calls.length = 0;
    await expect(syncJournal(client, fork.pair)).rejects.toThrow(/history.*recover/i);
    expect(calls).toEqual(["/api/journal", "/api/journal/changes"]);
    expect(await client.cursor()).toEqual(saved);
    expect(await client.event(original.id)).toEqual(original);
    expect(await client.pending()).toEqual([privateEntry]);
    await syncJournal(client, main.pair);
    expect((await client.cursor())?.after).toBe(4);
    expect(await client.unsent()).toBe(0);
  },
);

it("accepts unsynced legacy journals, but refuses to infer history for an unverified cursor", async () => {
  const { pair, id } = await hub();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    return realFetch(url, { ...init, headers });
  });
  const local = await open("local");
  const empty = await local.bind(id);
  await local.receive(empty, [], { ...empty, after: 0 });
  const first = await local.send(note("Only local"));
  await syncJournal(local, pair);
  expect((await local.cursor())?.history).toMatch(/^1:/);

  const old = await open("legacy");
  const oldCursor = await old.bind(id);
  await old.receive(oldCursor, [first], { ...oldCursor, after: 1 });
  const held = await old.send(note("Pending"));
  await expect(syncJournal(old, pair)).rejects.toThrow(/history.*recover/i);
  expect(await old.pending()).toEqual([held]);
  expect(await old.cursor()).toEqual({ ...oldCursor, after: 1 });
});

it("never uploads pending writing to a replacement hub even at the same address", async () => {
  const db = await open("private");
  const a = await hub(),
    b = await hub();
  let active = a;
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url);
    requests.push(init.method + " " + pathname);
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    return realFetch(active.pair.address + pathname + search, { ...init, headers });
  });
  await syncJournal(db, a.pair);
  await db.send(note("Only for the original"));
  requests.length = 0;
  active = b;
  await expect(syncJournal(db, { address: a.pair.address, token: b.pair.token })).rejects.toThrow(
    /different hub/,
  );
  expect(requests).toEqual(["GET /api/journal"]);
  expect(await db.unsent()).toBe(1);
  expect((await db.cursor())?.hub).toBe(a.id);
  active = a;
  await syncJournal(db, a.pair);
  expect(await db.unsent()).toBe(0);
});

it("refuses ambiguous origins, non-loopback HTTP, bad keys and cancelled requests before fetch", async () => {
  const db = await open("unpaired"),
    fetch = vi.fn(),
    token = "x".repeat(32);
  vi.stubGlobal("fetch", fetch);
  for (const address of [
    "http://host.test",
    "https://user:pass@host.test",
    "https://host.test/api",
    "https://host.test/?k=token",
    "https://*.test",
    "file:///tmp/test",
  ])
    await expect(syncJournal(db, { address, token })).rejects.toThrow();
  await expect(syncJournal(db, { address: origin, token: "short" })).rejects.toThrow();
  await expect(syncJournal(db, { address: origin, token }, AbortSignal.abort())).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  expect(await db.cursor()).toBeUndefined();
});

it("splits oversized UTF-8 batches and retains a local edit that arrives during acknowledgement", async () => {
  const { pair } = await hub();
  const db = await open("large");
  const lengths: number[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    if (init.method === "POST") lengths.push(Buffer.byteLength(String(init.body)));
    const reply = await realFetch(url, { ...init, headers });
    if (init.method === "POST" && lengths.length === 1)
      await db.send(note("Written during upload"), { id: uuid(50) });
    return reply;
  });
  const wide = note("海".repeat(32768));
  for (let i = 0; i < 44; i++) await db.send(wide, { id: uuid(i + 1) });
  await syncJournal(db, pair);
  expect(lengths).toHaveLength(2);
  expect(Math.max(...lengths)).toBeLessThanOrEqual(4 * 1024 * 1024);
  expect((await db.cursor())?.after).toBe(45);
  expect(await db.unsent()).toBe(0);
});

it("publishes completed prefixes and resumes an album with one successful PUT per connection", async () => {
  const { pair, id } = await hub();
  let writer = await open("commute");
  const media = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      pack(new Blob(["file " + i]), i < 2 ? "text/markdown" : "image/jpeg"),
    ),
  );
  for (let i = 0; i < 2; i++) {
    const file = media[i];
    await writer.send(
      { kind: "document", text: "", title: "Memo", file: file.ref },
      { id: uuid(i + 1), files: [file] },
    );
  }
  const photos = [2, 4].map((i) => ({
    file: media[i].ref,
    preview: media[i + 1].ref,
    width: 1,
    height: 1,
    name: "Walk",
  }));
  await writer.send({ kind: "photos", text: "", photos }, { id: uuid(3), files: media.slice(2) });
  let available = true;
  const uploaded: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    if (url.includes("/objects/")) expect(headers.get("X-Damai-Hub")).toBe(id);
    if (init.method === "PUT") {
      if (!available) throw Error("Disconnected");
      available = false;
      uploaded.push(url.split("/").at(-1)!);
    }
    return realFetch(url, { ...init, headers });
  });
  for (const remaining of [2, 1, 1, 1, 1, 0]) {
    available = true;
    const pass = syncJournal(writer, pair);
    if (remaining) await expect(pass).rejects.toThrow("Disconnected");
    else await pass;
    expect(await writer.unsent()).toBe(remaining);
    writer.close();
    writer = await open("commute");
  }
  expect(uploaded.sort()).toEqual(media.map((m) => m.ref.digest).sort());
  expect((await writer.cursor())?.after).toBe(3);
});

it("holds a corrupted offline file, sends independent messages and repairs it from a real peer", async () => {
  const { pair } = await hub();
  const writer = await open("damaged");
  const reader = await open("healthy");
  const doc = await pack(new Blob(["Blue hour"]), "text/markdown");
  const body = { kind: "document" as const, file: doc.ref, text: "", title: "The bay" };
  const broken = await writer.send(body, { files: [doc], id: uuid(1) });
  const other = await writer.send(note("Made the last bus"), { id: uuid(2) });
  const damage = async (bytes: string | null) => {
    const db = await openDB("damaged");
    try {
      if (bytes === null) await db.delete("files", doc.ref.digest);
      else await db.put("files", new TextEncoder().encode(bytes).buffer, doc.ref.digest);
    } finally {
      db.close();
    }
  };
  const uploads: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    if (init.method === "PUT") uploads.push(url);
    return realFetch(url, { ...init, headers });
  });
  await damage("Gray hour"); // same length
  await expect(syncJournal(writer, pair)).rejects.toThrow(InvalidAttachment);
  expect(uploads).toEqual([]);
  await expect(writer.markdown(broken)).rejects.toThrow(InvalidAttachment);
  expect(await writer.unsent()).toBe(1);
  expect(await writer.missing()).toBe(1);
  await syncJournal(reader, pair);
  expect(await reader.event(other.id)).toEqual(other);
  expect(await reader.event(broken.id)).toBeUndefined();
  await reader.send(body, { files: [doc], id: uuid(3) });
  await syncJournal(reader, pair);
  expect(uploads.length).toBe(1);
  await syncJournal(writer, pair);
  expect(await writer.unsent()).toBe(0);
  expect(await writer.markdown(broken)).toBe("Blue hour");
  await damage("x");
  await expect(writer.object(doc.ref)).rejects.toThrow(InvalidAttachment);
  await syncJournal(writer, pair);
  expect(await writer.markdown(broken)).toBe("Blue hour");
  await damage(null);
  expect(await writer.object(doc.ref)).toBeUndefined();
  expect(await writer.missing()).toBe(1);
  const privateFile = await pack(new Blob(["Unsent"]), "text/markdown");
  expect(await writer.object(privateFile.ref)).toBeUndefined();
  expect(await writer.missing()).toBe(1);
  await syncJournal(writer, pair);
  expect(await writer.markdown(broken)).toBe("Blue hour");
  expect(await writer.missing()).toBe(0);
  expect(uploads.length).toBe(1);
});
