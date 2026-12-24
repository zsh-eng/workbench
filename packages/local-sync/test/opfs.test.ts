import { checksum } from "../src/opfs/io";
import { it, expect } from "vitest";
import { cachedLogs } from "../src/opfs/worker";
import { Log, type Mutation } from "../src/opfs/log";
import {
  bind,
  bindTables,
  verifyCopy,
  syncPass,
  version,
  type Database,
  type Profile,
  type Stream,
} from "../src/opfs";
import { dispatch, group, streamKey, type Files } from "../src/opfs/profile";
import { PowerLoss, SimDisk } from "../lab/disk";
import { host, ORIGIN } from "./sync-host";

it("recovers every prefix of a multi-row frame, including an unacknowledged flush", () => {
  const changes: Mutation[] = [
    ["rows", "a", "愛"],
    ["outbox", "a", "1"],
    ["meta", "clock", "2"],
  ];
  for (let cut = 0; ; cut++) {
    const disk = new SimDisk();
    disk.chunk = 3;
    const log = new Log("a");
    log.commit(disk, [["rows", "a", "old"]]);
    const offset = log.bytes;
    disk.budget = cut;
    disk.failFlush = true;
    expect(() => log.commit(disk, changes)).toThrow(PowerLoss);
    const complete = !disk.failFlush;
    disk.failFlush = false;
    disk.budget = Infinity;
    const reopen = new Log("a");
    reopen.refresh(disk);
    expect(reopen.get("rows", "a")).toBe(complete ? "愛" : "old");
    expect(reopen.count("outbox")).toBe(+complete);
    expect(reopen.count("meta")).toBe(+complete);
    if (complete) break;
    expect(disk.getSize()).toBe(offset);
    reopen.commit(disk, changes);
    expect(reopen.revision).toBe(2);
  }
});

it("fails closed on wrong owner and corruption, never truncating a full frame", () => {
  const disk = new SimDisk();
  const log = new Log("a");
  log.commit(disk, [["t", "k", "v"]]);
  expect(() => new Log("b").refresh(disk)).toThrow("profile");
  for (let i = 0; i < disk.size; i++) {
    disk.data[i]! ^= 1;
    expect(() => new Log("a").refresh(disk)).toThrow();
    expect(disk.size).toBe(log.bytes);
    disk.data[i]! ^= 1;
  }
});

const profile: Profile = {
  app: "books",
  origin: ORIGIN,
  owner: { kind: "account", id: "user" },
};
const stream: Stream = {
  profile,
  generation: 1,
  namespace: "library",
  epoch: "one",
};
async function device(id: string) {
  const disks = new Map<string, SimDisk>();
  function tab(): Database {
    const files: Files = {
      exclusive: (_, fn) => fn(),
      withFile: cachedLogs(async (name) => {
        if (!disks.has(name)) disks.set(name, new SimDisk());
        return disks.get(name)!;
      }),
    };
    return (req) => dispatch(files, req, () => id);
  }
  const db = tab();
  await db({ op: "activate", profile, expected: 0 });
  return { db, disks, tab, run: bind(db, stream) };
}

it("keeps an edit made during HTTP push and syncs its retry to a fresh replica", async () => {
  const server = host();
  const a = await device("a"),
    b = await device("b");
  const edit = (value: string) =>
    a.run({ op: "edit", now: 100, edits: [{ key: "note", value }] });
  await edit("one");
  let injected = false;
  await syncPass(a.db, stream, async (input, init) => {
    const response = await server.fetch(input, init);
    if (!injected && String(input).endsWith("/push")) {
      injected = true;
      await edit("two");
      // A second tab reorganizes the outbox while the first ACK is in flight.
      await a.tab()({ op: "compact", stream });
    }
    return response;
  });
  expect(injected).toBe(true);
  expect(await a.run({ op: "stats" })).toMatchObject({
    bootstrapped: true,
    cursor: 0,
  });
  expect(await a.run({ op: "pending" })).toMatchObject([{ value: "two" }]);
  await syncPass(a.db, stream, server.fetch);
  await syncPass(b.db, stream, server.fetch);
  expect(await b.run({ op: "read" })).toMatchObject([{ value: "two" }]);
  expect(await a.run({ op: "pending" })).toEqual([]);
  server.resetEpoch();
  await expect(syncPass(a.db, stream, server.fetch)).rejects.toThrow();
});

it("rejects whole conflicting or over-limit batches and permits shrinking after downgrade", async () => {
  const { run } = await device("z");
  const [row] = await run({
    op: "edit",
    now: 30,
    edits: [{ key: "é", value: "猫" }],
  });
  const before = await run({ op: "stats" });
  expect(before).toMatchObject({ rows: 1, bytes: 5, pending: 1 });
  for (const limit of [
    { rows: 1, bytes: 30 },
    { rows: 10, bytes: 5 },
  ]) {
    await expect(
      run({
        op: "edit",
        now: 30,
        edits: [
          { key: "b", value: "8" },
          { key: "c", value: "9" },
        ],
        limit,
      }),
    ).rejects.toThrow("quota_exceeded");
  }
  await expect(
    run({
      op: "edit",
      now: 30,
      edits: [
        { key: "b", value: "1" },
        { key: "é", expected: null, value: "2" },
      ],
    }),
  ).rejects.toThrow("Version conflict");
  expect(await run({ op: "stats" })).toEqual(before);
  await run({
    op: "edit",
    now: 1,
    edits: [{ key: "é", value: null, expected: version(row!) }],
    limit: { rows: 0, bytes: 0 },
  });
  expect(await run({ op: "stats" })).toMatchObject({
    rows: 0,
    bytes: 0,
    tombstones: 1,
    pending: 1,
  });
});

it("fences stale completions even across A → B → A, with guest, origin and epoch isolation", async () => {
  const { db, run } = await device("a");
  await run({ op: "edit", now: 1, edits: [{ key: "k", value: "A" }] });
  const sent = await run({ op: "pending" });
  const guest = { ...profile, owner: { kind: "guest" as const, id: "user" } };
  const visit = await db({ op: "activate", profile: guest, expected: 1 });
  const local = bind(db, { ...stream, ...visit });
  expect(await local({ op: "read" })).toEqual([]);
  await local({ op: "edit", now: 2, edits: [{ key: "k", value: "guest" }] });
  expect(await local({ op: "scan", prefix: "k", limit: 1 })).toMatchObject([
    { value: "guest" },
  ]);
  await expect(local({ op: "pending" })).rejects.toThrow("Guest");
  expect((await local({ op: "stats" })).pending).toBe(0);
  await expect(db({ op: "activate", profile, expected: 1 })).rejects.toThrow(
    "changed",
  );
  const back = await db({ op: "activate", profile, expected: 2 });
  await expect(
    run({
      op: "receive",
      sent,
      records: [{ ...sent[0]!, deviceId: "a", serverSeq: 1 }],
    }),
  ).rejects.toThrow("changed");
  expect(await bind(db, { ...stream, ...back })({ op: "pending" })).toEqual(
    sent,
  );
  expect(
    await bind(db, { ...stream, ...back, epoch: "two" })({ op: "read" }),
  ).toEqual([]);
  const other = { ...profile, origin: "https://other.test" };
  expect(await db({ op: "generation", profile: other })).toBe(0);
});

it("compaction survives failures before and during pointer publication", async () => {
  const { db, disks, run } = await device("a");
  const key = streamKey(stream);
  for (let i = 0; i < 12; i++)
    await run({ op: "edit", now: i, edits: [{ key: "k", value: "data" + i }] });
  await run({ op: "edit", now: 1, edits: [{ key: "t", value: null }] });
  await run({ op: "checkpoint", cursor: 42 });
  const pending = await run({ op: "pending" });
  const initial = await run({ op: "stats" });
  const alternate = new SimDisk();
  disks.set(key + ".alternate", alternate);
  const control = disks.get(group(profile))!;
  for (const disk of [alternate, control]) {
    disk.budget = 23;
    await expect(db({ op: "compact", stream })).rejects.toThrow(PowerLoss);
    expect(await run({ op: "stats" })).toEqual(initial);
    expect(await run({ op: "pending" })).toEqual(pending);
  }
  control.failFlush = true;
  await expect(db({ op: "compact", stream })).rejects.toThrow(PowerLoss);
  expect(await run({ op: "stats" })).toMatchObject({
    cursor: 42,
    deviceId: initial.deviceId,
    hlc: initial.hlc,
    pending: 2,
    rows: 1,
    tombstones: 1,
  });
  expect(await run({ op: "pending" })).toEqual(pending);
  expect((await run({ op: "stats" })).fileBytes).toBeLessThan(
    initial.fileBytes,
  );
  await db({ op: "compact", stream });
  expect(alternate.size).toBe(0);
  expect(await run({ op: "pending" })).toEqual(pending);
  disks.get(key)!.truncate(0);
  await expect(run({ op: "read" })).rejects.toThrow("Missing snapshot");
});

it("refuses a reply that crosses a switch during a real HTTP pass", async () => {
  const { db, run } = await device("a");
  const server = host();
  await run({ op: "edit", now: 10, edits: [{ key: "k", value: "mine" }] });
  const other = { ...profile, owner: { ...profile.owner, id: "other" } };
  await expect(
    syncPass(db, stream, async (input, init) => {
      const response = await server.fetch(input, init);
      if (String(input).endsWith("/push"))
        await db({ op: "activate", profile: other, expected: 1 });
      return response;
    }),
  ).rejects.toThrow("Profile changed");
  expect(
    await bind(db, { ...stream, profile: other, generation: 2 })({
      op: "read",
    }),
  ).toEqual([]);
  const restored = await db({ op: "activate", profile, expected: 2 });
  const resume = { ...stream, ...restored };
  expect(await bind(db, resume)({ op: "pending" })).toHaveLength(1);
  await syncPass(db, resume, server.fetch);
  expect(await bind(db, resume)({ op: "pending" })).toHaveLength(0);
});

it("flushes a recovered complete pointer before a new acknowledged edit", async () => {
  const { db, run, tab, disks } = await device("a");
  await run({ op: "edit", now: 5, edits: [{ key: "k", value: "1" }] });
  const control = disks.get(group(profile))!;
  control.failFlush = true;
  await expect(db({ op: "compact", stream })).rejects.toThrow(PowerLoss);
  expect(control.size).toBeGreaterThan(control.durableSize);
  await bind(
    tab(),
    stream,
  )({ op: "edit", now: 6, edits: [{ key: "k", value: "2" }] });
  control.size = control.durableSize;
  expect(await bind(tab(), stream)({ op: "pending" })).toMatchObject([
    { value: "2" },
  ]);
});

it("never reuses an abandoned snapshot after a peer publishes one of equal size", async () => {
  const { db, run, tab, disks } = await device("a");
  await run({ op: "edit", now: 5, edits: [{ key: "k", value: "1" }] });
  disks.get(group(profile))!.budget = 15;
  await expect(db({ op: "compact", stream })).rejects.toThrow(PowerLoss);
  const staged = disks.get(streamKey(stream) + ".alternate")!.size;
  const peer = tab();
  await bind(
    peer,
    stream,
  )({ op: "edit", now: 6, edits: [{ key: "k", value: "2" }] });
  expect((await peer({ op: "compact", stream })).after).toBe(staged);
  expect(await run({ op: "pending" })).toMatchObject([{ value: "2" }]);
});

it("reads large and small frames across read-ahead boundaries, then only the appended suffix", () => {
  const disk = new SimDisk();
  const writer = new Log("a");
  const reader = new Log("a");
  const values = [
    "a".repeat(900000),
    "b".repeat(200000),
    "c".repeat(1100000),
    "猫",
  ];
  for (const [i, v] of values.entries())
    writer.commit(disk, [["r", String(i), v]]);
  reader.refresh(disk);
  for (const [i, v] of values.entries())
    expect(reader.get("r", String(i))).toBe(v);
  writer.commit(disk, [["r", "4", "last"]]);
  reader.refresh(disk);
  expect(reader.get("r", "4")).toBe("last");
  expect(reader.revision).toBe(5);
});

it("retains the original IEEE checksum on unaligned buffers and all tail lengths", () => {
  expect(checksum(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  const bytes = Uint8Array.from(
    { length: 2048 },
    (_, i) => (i * 73 + 11) % 256,
  );
  for (let start = 0; start < 8; start++) {
    for (const size of [0, 1, 7, 8, 9, 17, 1031 + start]) {
      const slice = bytes.subarray(start, start + size);
      let value = -1;
      for (const byte of slice) {
        value ^= byte;
        for (let b = 0; b < 8; b++)
          value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
      }
      expect(checksum(slice)).toBe(~value >>> 0);
    }
  }
});

it("merges sorted prefix pages with overwrites, new keys and tombstones across slot swaps", async () => {
  const { db, run, tab } = await device("a");
  const replica = bind(tab(), stream);
  const expected = new Map<string, string | null>();
  let state = 42;
  const pick = (n: number) =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
  for (let round = 0; round < 6; round++) {
    const batch = new Map<string, string | null>();
    for (let i = 0; i < 400; i++) {
      const key = ["A/", "B/", "猫/"][pick(3)]! + pick(300);
      batch.set(key, pick(5) ? "v" + round + "🐈".repeat(pick(56)) : null);
    }
    if (round === 0) batch.set("A/max", "x".repeat(65536));
    for (const [k, v] of batch) expected.set(k, v);
    await run({
      op: "edit",
      edits: [...batch].map(([key, value]) => ({ key, value })),
      now: 120 - round,
    });
    const keys = Array.from(expected.keys()).sort();
    const check = async () => {
      const stats = await replica({ op: "stats" });
      expect(stats.pending).toBe(keys.length);
      expect(stats.tombstones).toBe(
        keys.filter((k) => expected.get(k) === null).length,
      );
      const seen = [];
      for (const prefix of ["A/", "B/", "猫/"]) {
        let after: string | undefined;
        for (;;) {
          const page = await replica({ op: "scan", prefix, after, limit: 17 });
          if (!page.length) break;
          for (const row of page) {
            expect(row.isDeleted ? null : row.value).toBe(
              expected.get(row.key),
            );
            seen.push(row.key);
          }
          after = page.at(-1)!.key;
          if (seen.length > keys.length)
            throw new Error("scan did not advance");
        }
      }
      expect(seen).toEqual(keys);
      const mixed = [keys.at(-1)!, keys[0]!, "absent", keys[0]!];
      expect(
        (await replica({ op: "read", keys: mixed })).map((r) => r.key),
      ).toEqual(mixed.filter((k) => expected.has(k)));
    };
    await check();
    await db({ op: "compact", stream });
    await check();
  }
});

it("loads the directory on open and refuses unreadable blocks on demand and during compaction", async () => {
  const { db, disks, run, tab } = await device("a");
  await run({
    op: "edit",
    now: 1,
    edits: [
      { key: "a", value: "a".repeat(20000) },
      { key: "b", value: "b".repeat(20000) },
    ],
  });
  await db({ op: "compact", stream });
  const disk = disks.get(streamKey(stream) + ".alternate")!;
  const peer = tab();
  const read = bind(peer, stream);
  disk.data[16]! ^= 1;
  expect((await read({ op: "stats" })).rows).toBe(2);
  expect((await read({ op: "read", keys: ["b"] }))[0]!.key).toBe("b");
  await expect(read({ op: "read", keys: ["a"] })).rejects.toThrow("checksum");
  await expect(peer({ op: "compact", stream })).rejects.toThrow("checksum");
  disk.data[16]! ^= 1;
  expect((await read({ op: "read" })).length).toBe(2);
});

it("keeps another value in the same block readable if a payload byte is corrupt", async () => {
  const { db, disks, run, tab } = await device("a");
  await run({
    op: "edit",
    now: 1,
    edits: [
      { key: "a", value: "A_unique_string" },
      { key: "b", value: "untouched" },
    ],
  });
  await db({ op: "compact", stream });
  const disk = disks.get(streamKey(stream) + ".alternate")!;
  const offset = Buffer.from(disk.data).indexOf("A_unique_string");
  expect(offset).toBeGreaterThan(0);
  disk.data[offset]! ^= 1;
  const peer = tab();
  const read = bind(peer, stream);
  expect(await read({ op: "read", keys: ["b"] })).toMatchObject([
    { value: "untouched" },
  ]);
  await expect(read({ op: "read", keys: ["a"] })).rejects.toThrow("checksum");
  await expect(peer({ op: "compact", stream })).rejects.toThrow("checksum");
  disk.data[offset]! ^= 1;
  expect(await read({ op: "read", keys: ["a"] })).toMatchObject([
    { value: "A_unique_string" },
  ]);
});

it("compacts a maximally escaped legal value", async () => {
  const { db, run, tab } = await device("a");
  const value = "\0".repeat(64 * 1024);
  await run({ op: "edit", now: 1, edits: [{ key: "k", value }] });
  await db({ op: "compact", stream });
  expect(await bind(tab(), stream)({ op: "pending" })).toMatchObject([
    { key: "k", value },
  ]);
});

it("resumes a dropped full restore after a priority pull without marking it complete", async () => {
  const server = host();
  const { db, run, tab } = await device("local");
  for (let offset = 0; offset < 600; offset += 100) {
    await server.push(
      Array.from({ length: 100 }, (_, j) => ({
        key: offset + j === 599 ? "priority/last" : "other/" + (offset + j),
        value: "ok",
        hlc: { wallTimeMs: 1000, counter: offset + j },
        schemaVersion: 1,
        isDeleted: false,
      })),
    );
  }
  await run({ op: "edit", edits: [{ key: "local", value: "keep" }], now: 2 });
  const observed: number[] = [];
  const priority = ["priority/"];
  await expect(
    syncPass(db, stream, server.fetch, undefined, {
      priority,
      pullOnly: true,
      observer: {
        pulled(page) {
          observed.push(page.priority ? -1 : page.cursor!);
          if (!page.priority) throw Error("connection lost");
        },
        pushed() {
          throw Error("unexpected push");
        },
      },
    }),
  ).rejects.toThrow("connection lost");
  expect(observed).toEqual([-1, 500]);
  expect(await bind(tab(), stream)({ op: "stats" })).toMatchObject({
    cursor: 500,
    bootstrapped: false,
    pending: 1,
    rows: 502,
  });
  await db({ op: "compact", stream });
  const retry = tab();
  const requests: string[] = [];
  await syncPass(
    retry,
    stream,
    async (input, init) => {
      requests.push(String(input));
      return server.fetch(input, init);
    },
    undefined,
    { priority, pullOnly: true },
  );
  expect(requests).toHaveLength(1);
  expect(new URL(requests[0]!).searchParams.get("cursor")).toBe("500");
  expect(await run({ op: "stats" })).toMatchObject({
    cursor: 600,
    bootstrapped: true,
    rows: 601,
    pending: 1,
  });
});

it("leaves the last valid cursor and rows intact on a bad version or an invalid checkpoint", async () => {
  const server = host();
  const { db, run } = await device("local");
  const change = {
    key: '["notes","x"]',
    value: '{"id":"x","isDeleted":false}',
    isDeleted: false,
    schemaVersion: 2,
    hlc: { wallTimeMs: 51, counter: 0 },
  };
  await server.push([change]);
  await expect(
    syncPass(db, stream, server.fetch, undefined, {
      tables: { notes: { schemaVersion: 1 } },
    }),
  ).rejects.toThrow("Unsupported schema");
  await expect(
    run({
      op: "receive",
      records: [{ ...change, deviceId: "a", serverSeq: 2 }],
      resumeCursor: 1,
    }),
  ).rejects.toThrow("checkpoint");
  expect(await run({ op: "stats" })).toMatchObject({
    cursor: 0,
    bootstrapped: false,
    rows: 0,
  });
});

it("a profile switch while building the snapshot fences publication", async () => {
  const { db, disks, run } = await device("local");
  await run({ op: "edit", now: 10, edits: [{ key: "mine", value: "one" }] });
  const other = { ...profile, owner: { ...profile.owner, id: "other" } };
  let switched = false;
  const files: Files = {
    withFile: cachedLogs(async (name) => {
      if (!disks.has(name)) disks.set(name, new SimDisk());
      return disks.get(name)!;
    }),
    async exclusive(name, task) {
      const result = await task();
      if (
        !switched &&
        name === group(profile) &&
        disks.has(streamKey(stream) + ".alternate")
      ) {
        switched = true;
        await db({ op: "activate", profile: other, expected: 1 });
      }
      return result;
    },
  };
  await expect(
    dispatch(files, { op: "compact", stream }, () => "local"),
  ).rejects.toThrow("Profile changed");
  const back = await db({ op: "activate", profile, expected: 2 });
  expect(
    await bind(db, { ...stream, ...back })({ op: "pending" }),
  ).toMatchObject([{ key: "mine", value: "one" }]);
});

it("checks typed edits atomically and refuses to upload malformed legacy tombstones", async () => {
  const { db, run } = await device("a");
  const tables = { notes: { schemaVersion: 1 } };
  const typed = bindTables<{ notes: { id: string; isDeleted: boolean } }>(
    db,
    stream,
    tables,
  );
  const insert = typed
    .table("notes")
    .edit({ id: "one", isDeleted: false }, null);
  await expect(
    typed.commit([insert, { ...insert, key: '["notes","two"]' }]),
  ).rejects.toThrow("different replica");
  expect((await run({ op: "stats" })).rows).toBe(0);
  await run({
    op: "edit",
    now: 123,
    edits: [{ key: insert.key, value: null }],
  });
  const server = host();
  await expect(
    syncPass(db, stream, server.fetch, undefined, { tables }),
  ).rejects.toThrow();
  expect(server.requests.some((r) => r.endsWith("/push"))).toBe(false);
  expect((await run({ op: "stats" })).pending).toBe(1);
});

it("rejects cross-scope, partial, changed and occupied copy destinations", async () => {
  const { db, run, tab } = await device("a");
  const scope = {
    origin: ORIGIN,
    userId: "user",
    namespace: stream.namespace,
    epoch: stream.epoch,
  };
  const record = {
    key: "k",
    value: "v",
    schemaVersion: 1,
    deviceId: "b",
    serverSeq: 1,
    hlc: { wallTimeMs: 2, counter: 0 },
    isDeleted: false,
  };
  const source = { scope, count: 1, pages: () => [[record]] };
  await expect(
    verifyCopy(
      db,
      stream,
      { ...source, scope: { ...scope, userId: "other" } },
      tab,
    ),
  ).rejects.toThrow("scope");
  await expect(
    verifyCopy(db, stream, { ...source, pages: () => [] }, tab),
  ).rejects.toThrow("Incomplete");
  let calls = 0;
  await expect(
    verifyCopy(
      db,
      stream,
      { ...source, pages: () => [[{ ...record, value: String(calls++) }]] },
      tab,
    ),
  ).rejects.toThrow("mismatch");
  await expect(verifyCopy(db, stream, source, tab)).rejects.toThrow("empty");
  expect((await run({ op: "stats" })).bootstrapped).toBe(false);
});

it("rejects noncanonical table keys before any part of the page is committed", async () => {
  const server = host();
  const { db, run } = await device("a");
  const change = {
    key: '[ "notes", "x" ]',
    value: '{"id":"x","isDeleted":false}',
    isDeleted: false,
    schemaVersion: 1,
    hlc: { wallTimeMs: 5, counter: 0 },
  };
  await server.push([change]);
  await expect(
    syncPass(db, stream, server.fetch, undefined, {
      tables: { notes: { schemaVersion: 1 } },
    }),
  ).rejects.toThrow("Noncanonical");
  expect(await run({ op: "stats" })).toMatchObject({
    rows: 0,
    bootstrapped: false,
    cursor: 0,
  });
});

it("bounds escaped data in a single source page and verifies each row after compaction", async () => {
  const { db, tab } = await device("a");
  const value = "\0".repeat(65536);
  const page = Array.from({ length: 160 }, (_, i) => ({
    key: "note/" + i,
    deviceId: "phone",
    schemaVersion: 1,
    hlc: { wallTimeMs: 10, counter: i },
    value,
    isDeleted: false,
    serverSeq: i + 1,
  }));
  const report = await verifyCopy(
    db,
    stream,
    {
      scope: {
        origin: ORIGIN,
        userId: "user",
        namespace: stream.namespace,
        epoch: stream.epoch,
      },
      count: page.length,
      pages: () => [page],
    },
    tab,
  );
  expect(report.checked).toBe(page.length);
}, 15000);

it("fails closed if the original log disappears before its first compaction", async () => {
  const { run, disks, tab } = await device("local");
  await run({ op: "edit", edits: [{ key: "k", value: "pending" }], now: 5 });
  disks.delete(streamKey(stream));
  await expect(bind(tab(), stream)({ op: "stats" })).rejects.toThrow(
    "Missing snapshot",
  );
  await expect(tab()({ op: "compact", stream })).rejects.toThrow(
    "Missing snapshot",
  );
});

it("rejects an epoch change before switching profiles or opening a second outbox", async () => {
  const { db, run, tab } = await device("a");
  const open = {
    op: "open" as const,
    profile,
    namespace: "library",
    epoch: "one",
  };
  await db(open);
  await run({ op: "edit", edits: [{ key: "edit", value: "offline" }], now: 1 });
  await expect(
    tab()({ ...open, epoch: "two", expected: 1 }),
  ).rejects.toMatchObject({ code: "epoch_changed" });
  await expect(tab()({ ...open, epoch: "two" })).rejects.toMatchObject({
    code: "epoch_changed",
  });
  expect(await run({ op: "stats" })).toMatchObject({ pending: 1 });
  expect(
    (await tab()({ ...open, namespace: "other", epoch: "two" })).generation,
  ).toBe(1);
});

it("rejects mixed, stale, or copied typed edits across A, B and a reopened A", async () => {
  const { db } = await device("a");
  const library = (s: Stream) =>
    bindTables<{ notes: { id: string; isDeleted: boolean } }>(db, s, {
      notes: { schemaVersion: 1 },
    });
  const a = library(stream);
  const insert = a.table("notes").edit({ id: "mine", isDeleted: false }, null);
  expect(Object.isFrozen(insert)).toBe(true);
  const b = library({
    ...stream,
    ...(await db({
      op: "activate",
      profile: { ...profile, owner: { kind: "account", id: "b" } },
      expected: 1,
    })),
  });
  const own = b.table("notes").edit({ id: "other", isDeleted: false }, null);
  await expect(b.commit([own, insert])).rejects.toMatchObject({
    code: "profile_changed",
  });
  expect((await b.stats()).pending).toBe(0);
  const back = library({
    ...stream,
    ...(await db({ op: "activate", profile, expected: 2 })),
  });
  await expect(back.commit([insert])).rejects.toMatchObject({
    code: "profile_changed",
  });
  await expect(a.commit([insert])).rejects.toMatchObject({
    code: "profile_changed",
  });
  expect((await back.stats()).pending).toBe(0);
});

it("rejects an asymmetric local codec before any transactional writes", async () => {
  const { db, run } = await device("a");
  const bad = bindTables<{ notes: { id: string; isDeleted: boolean } }>(
    db,
    stream,
    {
      notes: {
        schemaVersion: 1,
        encode: () => JSON.stringify({ id: "wrong", isDeleted: false }),
      },
    },
  );
  const edit = bad.table("notes").edit({ id: "one", isDeleted: false }, null);
  await expect(bad.commit([edit])).rejects.toThrow("ID does not match");
  expect((await run({ op: "stats" })).pending).toBe(0);
});
