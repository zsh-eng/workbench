import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createEvent, type JournalEvent } from "../src/journal/model";
import { Journal, pack } from "../src/journal/store";
import { syncJournal } from "../src/journal/sync";

const id = (n: number) =>
  ("00000000-0000-4000-8000-" + n.toString(16).padStart(12, "0")) as ReturnType<
    Crypto["randomUUID"]
  >;
const pair = { address: "https://hub.example", token: "x".repeat(32) };
const identity = { id: id(999), version: 2 };
const history = (seq: number, branch = 0) =>
  seq ? seq + ":" + (seq + branch).toString(16).padStart(32, "0") : "0";
const empty = (seq: number) =>
  Response.json({ events: [], low: 0, high: 0, more: false, history: history(seq) });
const note = (text: string) => ({ kind: "text" as const, text });
const when = { at: 1700000000000, offset: 480 };
const open: Journal[] = [];
async function restart() {
  const journal = await Journal.open("simulation");
  open.push(journal);
  return journal;
}
beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("indexedDB", new IDBFactory());
  let serial = 1000;
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => id(serial++));
});
afterEach(() => {
  for (const journal of open.splice(0)) journal.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const cuts = [
  "identity",
  "newest",
  "cursor",
  "upload",
  "refusal",
  "receipt",
  "missing-history",
  "wrong-tip",
  "rewind",
  "fork",
  "abort",
  "ack",
  "before",
  "after",
  "metadata",
  "download",
];
const first = Number(process.env.DAMAI_JOURNAL_SYNC_SEED ?? 0);
const runs = Number(
  process.env.DAMAI_JOURNAL_SYNC_CASES ?? (process.env.DAMAI_JOURNAL_SYNC_SEED ? 1 : cuts.length),
);
if (first >>> 0 !== first || !Number.isInteger(runs) || runs < 1 || runs > 128)
  throw Error("Use an unsigned DAMAI_JOURNAL_SYNC_SEED and 1–128 DAMAI_JOURNAL_SYNC_CASES.");

// The oracle is an append-only array with sparse sequence numbers. Deliver
// tiny, varying pages and insert a concurrent revision while a POST is in flight.
for (let i = 0; i < runs; i++) {
  const seed = (first + i) >>> 0,
    cut = cuts[seed % cuts.length];
  it("resumes the journal after " + cut + ", seed " + seed, async () => {
    let state = Math.imul(seed, 0x9e3779b1) >>> 0;
    const pick = (n: number) =>
      Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
    const ctrl = new AbortController();
    let failed = false;
    function fault(place: string) {
      if (failed || place !== cut) return false;
      failed = true;
      return true;
    }
    let journal = await restart();
    const attachment = await pack(new Blob(["# Drift 🌊 " + seed]), "text/markdown");
    const root = await journal.send(
      { kind: "document", title: "Drift", text: "Drift", file: attachment.ref },
      { id: id(20), when, files: [attachment] },
    );
    const child = await journal.send(note("local"), { id: id(21), parents: [root], when });
    const sibling = createEvent(
      note("concurrent"),
      id(98),
      [root],
      { ...when, at: when.at - 1 },
      id(22),
    );
    const voice = await pack(new Blob(["Audio " + seed]), "audio/mp4");
    const remote = [createEvent(note("start"), id(99), [], when, id(1))];
    for (let n = 2; n <= 8; n++) {
      const parents = pick(3) ? [remote[pick(remote.length)]] : [];
      remote.push(createEvent(note("é\n" + n), id(99), parents, when, id(n)));
    }
    remote.push(
      createEvent(
        { kind: "voice", file: voice.ref, text: "", peaks: [0, 128], duration: 500 },
        id(99),
        [],
        when,
        id(9),
      ),
    );
    const expected = [...remote, root, child, sibling];
    const stride = 2 + pick(6);
    const seq = (index: number) => stride * (index + 1);
    let uploaded = false,
      committed = false;
    if (fault("cursor")) vi.spyOn(journal, "receive").mockRejectedValueOnce(Error("Disk full"));
    if (fault("ack")) vi.spyOn(journal, "acknowledge").mockRejectedValueOnce(Error("Restart"));
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const { pathname, searchParams: q } = new URL(url);
      if (pathname === "/api/journal")
        return Response.json(fault("identity") ? { ...identity, version: 1 } : identity);
      if (init.method === "HEAD")
        return uploaded
          ? new Response(null, { headers: { "Content-Length": String(attachment.ref.size) } })
          : new Response(null, { status: 404 });
      if (init.method === "PUT") {
        expect(pathname.endsWith(attachment.ref.digest)).toBe(true);
        expect(await (init.body as Blob).text()).toBe(await attachment.blob.text());
        uploaded = true;
        if (fault("upload")) throw Error("Lost upload response");
        return Response.json({ ok: true });
      }
      if (init.method === "POST") {
        expect(uploaded).toBe(true);
        expect(JSON.parse(String(init.body)).events).toEqual([root, child]);
        if (fault("refusal")) return new Response("Private rejection", { status: 409 });
        if (!committed) {
          remote.push(root, child, sibling);
          committed = true;
        }
        if (fault("receipt")) return Response.json({ ok: false });
        if (fault("missing-history")) return Response.json({ ok: true });
        if (fault("rewind")) return Response.json({ ok: true, history: history(seq(7)) });
        if (fault("fork")) return Response.json({ ok: true, history: history(seq(8), 1) });
        if (fault("abort")) ctrl.abort();
        return Response.json({ ok: true, history: history(seq(remote.length - 1)) });
      }
      if (pathname.endsWith(voice.ref.digest))
        return new Response(
          fault("download") ? new Blob([new Uint8Array(voice.ref.size)]) : voice.blob,
        );
      expect(pathname).toBe("/api/journal/changes");
      const direction = q.has("before") ? "before" : q.has("after") ? "after" : "newest";
      const edge = Number(q.get(direction));
      const rows = remote
        .map((event, index) => ({ event, n: seq(index) }))
        .filter(({ n }) =>
          direction === "after" ? n > edge : direction === "before" ? n < edge : true,
        );
      if (direction !== "after") rows.reverse();
      const page = rows.slice(0, 1 + pick(3));
      const keys = page.map((row) => row.n);
      const data = {
        events: page.map((row) => row.event),
        more: page.length < rows.length,
        low: keys.length ? Math.min(...keys) : 0,
        high: keys.length ? Math.max(...keys) : 0,
        history: history(seq(remote.length - 1)),
      };
      if (fault(direction)) {
        if (direction === "after") data.low = edge;
        else if (direction === "before") data.high = edge;
        else {
          data.more = true;
          data.events = [];
        }
      }
      if (fault("wrong-tip")) data.history = history(data.high + 1);
      if (fault("metadata")) data.events[0] = { ...data.events[0], clock: -1 };
      return Response.json(data);
    });
    await expect(syncJournal(journal, pair, ctrl.signal)).rejects.toThrow();
    expect(failed).toBe(true);
    const partial = await journal.cursor();
    if (["identity", "newest", "metadata", "cursor", "wrong-tip"].includes(cut))
      expect(partial?.after).toBeUndefined();
    if (
      [
        "upload",
        "refusal",
        "receipt",
        "abort",
        "ack",
        "missing-history",
        "rewind",
        "fork",
      ].includes(cut)
    )
      expect(await journal.unsent()).toBe(2);
    if (cut === "download") {
      expect(await journal.missing()).toBe(1);
      expect(partial?.before).toBeUndefined();
      expect(await journal.object(voice.ref)).toBeUndefined();
    }
    journal.close();
    journal = await restart();
    await syncJournal(journal, pair);
    await syncJournal(journal, pair);
    expect(await journal.cursor()).toEqual({
      hub: identity.id,
      after: seq(expected.length - 1),
      history: history(seq(expected.length - 1)),
      before: undefined,
    });
    expect(await journal.unsent()).toBe(0);
    expect(await journal.missing()).toBe(0);
    expect(await journal.count()).toBe(new Set(expected.map((e) => e.message)).size);
    for (const event of expected) expect(await journal.event(event.id)).toEqual(event);
    expect(await journal.head(root.id)).toEqual({
      event: child,
      count: 3,
      tips: [child.id, sibling.id],
    });
    expect(await (await journal.object(voice.ref))?.text()).toBe(await voice.blob.text());
  });
}

it("ignores a slow window's stale newest page after a second has advanced both cursors", async () => {
  const slow = await restart(),
    fast = await restart();
  const one = createEvent(note("First"), id(99), [], when, id(1));
  const two = createEvent(note("Second"), id(99), [], when, id(2));
  const gate = Promise.withResolvers<void>(),
    pending = Promise.withResolvers<void>();
  let held = false;
  function page(events: JournalEvent[], low: number, high: number, more = false, tip = 2) {
    return Response.json({ events, low, high, more, history: history(tip) });
  }
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams: q } = new URL(url);
    if (pathname === "/api/journal") return Response.json(identity);
    if (!held) {
      held = true;
      pending.resolve();
      await gate.promise;
      return page([one], 1, 1, false, 1);
    }
    if (q.has("after")) {
      expect(q.get("after")).toBe("2");
      return page([], 0, 0);
    }
    return q.has("before") ? page([one], 1, 1) : page([two], 2, 2, true);
  });
  const late = syncJournal(slow, pair);
  await pending.promise;
  try {
    await syncJournal(fast, pair);
  } finally {
    gate.resolve();
  }
  await late;
  expect(await slow.cursor()).toEqual({
    hub: identity.id,
    after: 2,
    before: undefined,
    history: history(2),
  });
  expect(await slow.count()).toBe(2);
});

it("preserves a second tab's receipt when an older POST returns before either tab pulls", async () => {
  const slow = await restart(),
    fast = await restart();
  const local = await slow.send(note("First"), { id: id(1), when });
  const log: JournalEvent[] = [];
  let posts = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    const witness = new Headers(init.headers).get("X-Damai-History");
    if (pathname === "/api/journal") return Response.json(identity);
    if (init.method === "POST") {
      expect(JSON.parse(String(init.body)).events).toEqual([local]);
      if (++posts === 1) {
        // While seq 1's reply is in flight another tab has already
        // committed seq 2. Its read cursor is still at zero.
        log.push(local);
        const other = await fast.send(note("Second"), { id: id(2), when });
        log.push(other);
        const old = (await fast.cursor())!;
        await fast.acknowledge(old, [other], history(2));
        await expect(
          slow.receive(old, [local], { ...old, after: 1, history: history(1) }),
        ).rejects.toThrow(/window/);
        return Response.json({ ok: true, history: history(1) });
      }
      expect(witness).toBe(history(2));
      return Response.json({ ok: true, history: history(2) });
    }
    if (!log.length) return empty(0);
    expect(witness).toBe(history(2));
    if (searchParams.get("after") === "2") return empty(2);
    expect(searchParams.get("after")).toBe("0");
    expect(await slow.pending()).toEqual([local]);
    return Response.json({ events: log, low: 1, high: 2, more: false, history: history(2) });
  });
  await syncJournal(slow, pair);
  expect(posts).toBe(2);
  expect(await fast.cursor()).toMatchObject({ after: 2, history: history(2) });
  expect(await slow.unsent()).toBe(0);
});

it("rolls back the receipt and outbox together if acknowledgement storage is interrupted", async () => {
  const journal = await restart();
  const old = await journal.bind(identity.id);
  const local = await journal.send(note("Waiting"), { id: id(1), when });
  const fail = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(() => {
    throw Error("Interrupted");
  });
  await expect(journal.acknowledge(old, [local], history(1))).rejects.toThrow("Interrupted");
  fail.mockRestore();
  journal.close();
  const next = await restart();
  expect(await next.pending()).toEqual([local]);
  expect(await next.cursor()).toEqual(old);
});

it("checks the newest durable receipt before a PUT even if it changed during a local file read", async () => {
  const slow = await restart(),
    fast = await restart();
  const doc = await pack(new Blob(["Private"]), "text/markdown");
  const local = await slow.send(
    { kind: "document", title: "File", text: "", file: doc.ref },
    { when, id: id(1), files: [doc] },
  );
  const read = slow.object.bind(slow);
  vi.spyOn(slow, "object").mockImplementationOnce(async (ref) => {
    const other = await fast.send(note("Second tab"), { id: id(2), when });
    await fast.acknowledge((await fast.cursor())!, [other], history(1));
    return read(ref);
  });
  const operations: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === "/api/journal") return Response.json(identity);
    if (path.endsWith("/changes")) return empty(0);
    operations.push(init.method!);
    if (init.method === "HEAD") return new Response(null, { status: 404 });
    expect(new Headers(init.headers).get("X-Damai-History")).toBe(history(1));
    return new Response(null, { status: 412 });
  });
  await expect(syncJournal(slow, pair)).rejects.toThrow(/history.*recover/i);
  expect(operations).toEqual(["HEAD", "PUT"]);
  expect(await slow.pending()).toEqual([local]);
  expect(await slow.cursor()).toMatchObject({ after: 0, history: history(1) });
});

it("drains several pages of attachments behind missing and corrupt previews, retrying each only once per pass", async () => {
  const journal = await restart();
  const media = await Promise.all(
    Array.from({ length: 16 }, (_, i) => pack(new Blob(["image " + i]), "image/jpeg")),
  );
  const photos = media.slice(0, 8).map(({ ref }, i) => ({
    name: String(i),
    width: 10,
    height: 10,
    preview: ref,
    file: media[i + 8].ref,
  }));
  const album = createEvent({ kind: "photos", text: "Album", photos }, id(99), [], when, id(1));
  const cursor = await journal.bind(identity.id);
  await journal.receive(cursor, [album], { ...cursor, after: 1, history: history(1) });
  const [missing, broken] = await journal.needs(2, true);
  const attempted: string[] = [];
  let repaired = false;
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname;
    if (path === "/api/journal") return Response.json(identity);
    if (path.endsWith("/changes")) return empty(1);
    const digest = path.split("/").at(-1)!;
    attempted.push(digest);
    if (!repaired && digest === missing.digest) return new Response(null, { status: 404 });
    if (!repaired && digest === broken.digest) return new Response(new Uint8Array(broken.size));
    return new Response(media.find((m) => m.ref.digest === digest)!.blob);
  });
  await expect(syncJournal(journal, pair)).rejects.toThrow(/HTTP 404/);
  expect(attempted.slice(0, 8).sort()).toEqual(photos.map((p) => p.preview.digest).sort());
  expect([...attempted].sort()).toEqual(media.map((m) => m.ref.digest).sort());
  expect(await journal.needs()).toEqual([missing, broken]);
  attempted.length = 0;
  repaired = true;
  await syncJournal(journal, pair);
  expect(attempted).toEqual([missing.digest, broken.digest]);
  expect(await journal.missing()).toBe(0);
});

it("stops a twenty-file queue on the first transport, authentication, abort or storage failure", async () => {
  const journal = await restart();
  const media = await Promise.all(
    Array.from({ length: 20 }, (_, i) => pack(new Blob(["file " + i]), "image/jpeg")),
  );
  const photos = media.slice(0, 10).map(({ ref }, i) => ({
    file: media[i + 10].ref,
    preview: ref,
    width: 1,
    height: 1,
    name: "Walk",
  }));
  const album = createEvent({ kind: "photos", text: "", photos }, id(99), [], when, id(1));
  const cursor = await journal.bind(identity.id);
  await journal.receive(cursor, [album], { ...cursor, after: 1, history: history(1) });
  for (const fault of ["offline", "quota", "abort", 401, 403, 500] as const) {
    const ctrl = new AbortController();
    let attempted = 0;
    if (fault === "quota")
      vi.spyOn(journal, "download").mockRejectedValueOnce(
        new DOMException("Full", "QuotaExceededError"),
      );
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(url).pathname;
      if (path === "/api/journal") return Response.json(identity);
      if (path.endsWith("/changes")) return empty(1);
      attempted++;
      if (fault === "offline") throw Error("Disconnected");
      if (typeof fault === "number") return new Response(null, { status: fault });
      if (fault === "abort") ctrl.abort();
      return new Response(media.find((m) => path.endsWith(m.ref.digest))!.blob);
    });
    await expect(syncJournal(journal, pair, ctrl.signal)).rejects.toThrow();
    expect(attempted).toBe(1);
    expect(await journal.missing()).toBe(20);
  }
});

// A simulated object is corrupt on the first two passes. Remove it before
// pass three so only a verified local copy can refill the missing digest.
for (let i = 0; i < runs; i++) {
  const seed = (first + i) >>> 0,
    fault = ["HEAD", "PUT", "size"][seed % 3];
  it("holds only dependent uploads through " + fault + " corruption, seed " + seed, async () => {
    let state = seed;
    const pick = (n: number) =>
      Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
    let journal = await restart();
    const doc = await pack(new Blob(["Private draft"]), "text/markdown");
    const body = { kind: "document" as const, file: doc.ref, title: "First", text: "" };
    const blocked = await journal.send(body, { id: id(1), when, files: [doc] });
    const healthy = await journal.send(note("Another"), { id: id(2), when });
    const rows = [blocked, healthy];
    for (let n = 3; n <= 20; n++) {
      const parent = rows[pick(rows.length)];
      rows.push(await journal.send(note("Revision " + n), { id: id(n), when, parents: [parent] }));
    }
    const pending = rows.filter((e) => e.message === blocked.id);
    const committed = new Set<string>();
    const log: JournalEvent[] = [];
    let repaired = false,
      checks = 0,
      writes = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/api/journal") return Response.json(identity);
      if (path.endsWith("/changes")) {
        const edge = Number(new URL(url).searchParams.get("after"));
        if (edge === log.length) return empty(log.length);
        return Response.json({
          events: log.slice(edge),
          low: edge + 1,
          high: log.length,
          more: false,
          history: history(log.length),
        });
      }
      if (init.method === "POST") {
        const { events } = JSON.parse(String(init.body)) as { events: JournalEvent[] };
        for (const event of events) {
          expect(repaired || event.message !== blocked.id).toBe(true);
          expect(event.parents.every((parent) => committed.has(parent))).toBe(true);
          expect(committed.has(event.id)).toBe(false);
          committed.add(event.id);
          log.push(event);
        }
        return Response.json({ ok: true, history: history(log.length) });
      }
      expect(path.endsWith(doc.ref.digest)).toBe(true);
      if (init.method === "HEAD") {
        checks++;
        if (!repaired && fault === "size")
          return new Response(null, { headers: { "Content-Length": "99" } });
        return new Response(null, { status: !repaired && fault === "HEAD" ? 422 : 404 });
      }
      expect(init.method).toBe("PUT");
      if (!repaired) {
        expect(fault).toBe("PUT");
        return new Response(null, { status: 422 });
      }
      expect(await (init.body as Blob).text()).toBe(await doc.blob.text());
      writes++;
      return Response.json({ ok: true });
    });
    for (let pass = 1; pass <= 2; pass++) {
      await expect(syncJournal(journal, pair)).rejects.toThrow(/422|size/);
      expect(checks).toBe(pass);
      expect(committed.size).toBe(rows.length - pending.length);
      expect((await journal.pending()).map((e) => e.id).sort()).toEqual(
        pending.map((e) => e.id).sort(),
      );
      journal.close();
      journal = await restart();
    }
    repaired = true;
    await syncJournal(journal, pair);
    expect(writes).toBe(1);
    expect(committed.size).toBe(rows.length);
    expect(await journal.unsent()).toBe(0);
  });
}

it("stops uploads immediately on global failures even when other entries are ready", async () => {
  const journal = await restart();
  const file = await pack(new Blob(["File"]), "text/markdown");
  await journal.send(
    { kind: "document", file: file.ref, title: "First", text: "" },
    { id: id(1), when, files: [file] },
  );
  await journal.send(note("Later"), { id: id(2), when });
  for (const fault of ["offline", "abort", "quota", 401, 403, 409, 500] as const) {
    const ctrl = new AbortController();
    const requests: string[] = [];
    if (fault === "quota")
      vi.spyOn(journal, "object").mockRejectedValueOnce(
        new DOMException("Full", "QuotaExceededError"),
      );
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/api/journal") return Response.json(identity);
      if (path.endsWith("/changes")) return empty(0);
      requests.push(init.method!);
      if (fault === "offline") throw Error("Offline");
      if (fault === "abort") ctrl.abort();
      return new Response(null, {
        status: typeof fault === "number" ? fault : fault === "abort" ? 422 : 404,
      });
    });
    await expect(syncJournal(journal, pair, ctrl.signal)).rejects.toThrow();
    expect(requests).toEqual(["HEAD"]);
    expect(await journal.unsent()).toBe(2);
  }
});
