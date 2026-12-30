import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { localDay, type JournalEvent, type JournalBody } from "../src/journal/model";
import { Journal, type Cursor, type Head } from "../src/journal/store";
import {
  around,
  capacity,
  chunk,
  extend,
  latest,
  results,
  type Kind,
  type Slice,
} from "../src/journal/stream";

const id = (n: number) =>
  ("129d2ba0-5988-43d3-a5b3-" + n.toString(16).padStart(12, "0")) as ReturnType<
    Crypto["randomUUID"]
  >;
const open: Journal[] = [];
beforeEach(() => {
  let n = 2000;
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => id(n++));
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("BroadcastChannel", undefined);
});
afterEach(() => {
  for (const db of open.splice(0)) db.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the actual match in an excerpt when normalization expands or contracts a long prefix", async () => {
  const db = await Journal.open("query");
  open.push(db);
  const when = { at: 1700000000000, offset: 0 };
  for (const prefix of ["ﬃ".repeat(32), "e\u0301".repeat(140)])
    await db.send({ kind: "text", text: prefix + " needle 🌊" }, { when });
  const hits = [];
  for await (const page of results(db, "NEEDLE", new AbortController().signal)) hits.push(...page);
  expect(hits).toHaveLength(2);
  expect(hits.map((h) => h.excerpt)).toEqual([
    expect.stringContaining("needle"),
    expect.stringContaining("needle"),
  ]);
});

// Materialize each window afresh from immutable upstream facts. This oracle
// has no indexes, stored head, retained page edges or incremental tip updates.
const number = (s: string) => Number.parseInt(s.slice(-12), 16);
const chronological = (a: JournalEvent, b: JournalEvent) =>
  a.createdAt - b.createdAt || number(a.message) - number(b.message);
const rank = (a: JournalEvent, b: JournalEvent) =>
  b.clock - a.clock || b.editedAt - a.editedAt || number(b.id) - number(a.id);
type Peer = { db: Journal; seen: Map<string, JournalEvent>; cursor: Cursor };
function heads(peer: Peer, kind?: Kind) {
  const map = new Map<string, JournalEvent[]>();
  for (const e of peer.seen.values()) {
    const history = map.get(e.message) ?? [];
    history.push(e);
    map.set(e.message, history);
  }
  return [...map.values()]
    .map((history) => {
      const event = history.sort(rank)[0];
      const superseded = new Set(history.flatMap((e) => e.parents));
      const tips = history
        .map((e) => e.id)
        .filter((id) => !superseded.has(id))
        .sort();
      return { event, tips, count: history.length };
    })
    .filter((h) => !kind || h.event.body.kind === kind)
    .sort((a, b) => chronological(a.event, b.event));
}

async function deliver(peer: Peer, events: JournalEvent[], change: Partial<Cursor>) {
  const next = { ...peer.cursor, ...change };
  await peer.db.receive(peer.cursor, events, next);
  peer.cursor = next;
  for (const e of events) peer.seen.set(e.id, e);
  expect(await peer.db.cursor()).toEqual(next);
}

function checkSlice(got: Slice, all: Head[], from: number, to: number) {
  expect(got.rows.length).toBeLessThanOrEqual(capacity);
  expect(got.earlier).toBe(from > 0);
  expect(got.later).toBe(to < all.length);
  expect(got.rows).toEqual(all.slice(from, to));
}

async function probe(peer: Peer, anchor: Head, kind: Kind | undefined, left: number) {
  const all = heads(peer, kind);
  const index = all.filter((h) => chronological(h.event, anchor.event) < 0).length;
  const found = all[index]?.event.message === anchor.event.message;
  const from = Math.max(0, index - left),
    to = Math.min(all.length, index + capacity - left - Number(!found));
  const slice = await around(peer.db, anchor, kind, left);
  checkSlice(slice, all, from, to);
  if (slice.earlier) {
    const older = Math.max(0, from - chunk);
    checkSlice(
      await extend(peer.db, slice, false, kind),
      all,
      older,
      Math.min(older + capacity, to),
    );
  }
  if (slice.later) {
    const newer = Math.min(all.length, to + chunk);
    checkSlice(
      await extend(peer.db, slice, true, kind),
      all,
      Math.max(from, newer - capacity),
      newer,
    );
  }
}

const first = Number(process.env.DAMAI_JOURNAL_PROJECTION_SEED ?? 23);
const runs = Number(
  process.env.DAMAI_JOURNAL_PROJECTION_CASES ?? (process.env.DAMAI_JOURNAL_PROJECTION_SEED ? 1 : 3),
);
if (first >>> 0 !== first || !Number.isInteger(runs) || runs < 1 || runs > 128)
  throw Error(
    "Use an unsigned DAMAI_JOURNAL_PROJECTION_SEED and 1–128 DAMAI_JOURNAL_PROJECTION_CASES.",
  );

for (let run = 0; run < runs; run++) {
  const seed = (first + run) >>> 0;
  it(
    "projects three offline branches through cursor and anchor changes, seed " + seed,
    async () => {
      let state = Math.imul(seed, 0x9e3779b1) >>> 0;
      const pick = (n: number) =>
        Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
      const midnight = Date.UTC(2028, 2, 1);
      const offsets = [-840, -210, 0, 345, 765, 840];
      const offset = () => offsets[pick(offsets.length)];
      const body = (text: string, place: boolean): JournalBody =>
        place ? { kind: "place", text, latitude: 1, longitude: 103 } : { kind: "text", text };
      const roots = Array.from({ length: capacity + 17 }, (_, i): JournalEvent => {
        const at = midnight + (pick(3) - 1) * 1000;
        return {
          v: 1,
          id: id(i + 1),
          message: id(i + 1),
          actor: id(400),
          clock: 1,
          parents: [],
          createdAt: at,
          editedAt: at,
          offset: offset(),
          body: body("Archive " + i, pick(4) === 0),
        };
      });
      const [root] = roots.splice(68, 1);
      root.createdAt = root.editedAt = midnight;
      root.body = body("Track 🌊", false);
      const prior: JournalEvent[] = [];
      while (roots.length) prior.push(...roots.splice(pick(roots.length), 1));
      // A newer entry in the hub log can be an edit of an old message
      // whose original is still outside the downloaded history.
      const cut = 26 + pick(13),
        hidden = prior[pick(cut)];
      const replacement: JournalEvent = {
        ...hidden,
        id: id(450),
        clock: 2,
        parents: [hidden.id],
        editedAt: midnight - 5000,
        body: body("Archive corrected", hidden.body.kind === "text"),
      };
      const newest = [root, replacement, ...prior.slice(cut).reverse()];
      const actors: Peer[] = [];
      for (const name of ["A", "B", "C"]) {
        const db = await Journal.open(name);
        open.push(db);
        const peer = { db, seen: new Map<string, JournalEvent>(), cursor: await db.bind(id(700)) };
        actors.push(peer);
        await deliver(peer, newest, { after: 500, before: cut + 1 });
      }
      const [a, b, c] = actors;
      const abort = new AbortController();
      const search = results(a.db, "track", abort.signal);
      const hit = await search.next();
      if (hit.done) throw Error("Missing original search result");
      const stale = hit.value[0].head;
      const order = [501, 502, 503, 504, 505, 506, 507];
      async function edit(peer: Peer, parents: JournalEvent[], text: string, place: boolean) {
        const when = { at: midnight - 86400000, offset: offset() };
        const e: JournalEvent = {
          v: 1,
          actor: peer.db.actor,
          id: id(order.splice(pick(order.length), 1)[0]),
          createdAt: midnight,
          editedAt: when.at,
          offset: root.offset,
          message: root.id,
          clock: 1 + Math.max(...parents.map((p) => p.clock)),
          parents: parents.map((p) => p.id).sort(),
          body: body(text, place),
        };
        expect(await peer.db.send(e.body, { when, parents, id: e.id })).toEqual(e);
        peer.seen.set(e.id, e);
        return e;
      }
      const x = await edit(a, [root], "Breeze", true);
      const y = await edit(b, [root], "Quiet", false);
      const z = await edit(c, [root], "Ocean", true);
      abort.abort();
      expect((await search.next()).done).toBe(true);
      await probe(a, stale, "text", chunk);
      for (const peer of [a, b]) await deliver(peer, [x, y], { after: 504 });
      // Two resolutions both miss C. C also edits again while disconnected.
      const u = await edit(a, [y, x], "Hill", false);
      const v = await edit(b, [x, y], "Bay", true);
      const w = await edit(c, [z], "Light", !!pick(2));
      const branch = [x, y, z, u, v, w];
      for (const peer of actors) {
        const old = peer.cursor;
        const backfill = prior.slice(0, cut).reverse();
        const forward = branch.slice(peer === c ? 0 : 2);
        const back = () => deliver(peer, backfill, { before: undefined });
        const ahead = () => deliver(peer, forward, { after: 521 });
        const [one, two] = pick(2) ? [back, ahead] : [ahead, back];
        await one();
        // A stale request from another tab may advance neither watermark.
        await expect(
          peer.db.receive(old, [...backfill, ...forward], { ...old, after: 999 }),
        ).rejects.toThrow();
        expect(await peer.db.count()).toBe(heads(peer).length);
        expect(await peer.db.cursor()).toEqual(peer.cursor);
        await probe(peer, stale, undefined, chunk + pick(chunk + 1));
        await two();
        await deliver(peer, [u, z, v, w], { after: 525 });
        expect(await peer.db.head(hidden.id)).toEqual({
          event: replacement,
          count: 2,
          tips: [replacement.id],
        });
        const head = await peer.db.head(root.id);
        expect(head?.tips).toEqual([u.id, v.id, w.id].sort());
        expect(await peer.db.versions(root.id)).toEqual([root, ...branch].sort(rank));
        await probe(peer, stale, pick(2) ? "text" : "place", chunk);
      }
      const resolved = await edit(c, [w, u, v], "Archive restored", false);
      for (const peer of actors) {
        await deliver(peer, [resolved, root, resolved], { after: 530 });
        const all = heads(peer);
        expect(await peer.db.head(root.id)).toEqual({
          event: resolved,
          count: 8,
          tips: [resolved.id],
        });
        checkSlice(await latest(peer.db), all, all.length - chunk, all.length);
        const hits: Head[] = [];
        for await (const page of results(peer.db, "Archive", new AbortController().signal))
          hits.push(...page.map((hit) => hit.head));
        expect(hits).toEqual([...all].reverse());
        for (const { event } of hits) {
          const yesterday = event.offset < 0 || (event.offset === 0 && event.createdAt < midnight);
          expect(localDay(event)).toBe(yesterday ? "2028-02-29" : "2028-03-01");
        }
        await probe(peer, hits[pick(hits.length)], undefined, chunk);
      }
    },
  );
}
