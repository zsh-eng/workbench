import { deepStrictEqual, strictEqual } from "node:assert";
import { bind, type Database, type Stream } from "../src/opfs/index.js";
import { dispatch, group, streamKey, type Files } from "../src/opfs/profile.js";
import { cachedLogs } from "../src/opfs/worker.js";
import { PowerLoss, SimDisk } from "./disk.js";

/** Run the real maintenance state machine with another tab scheduled at
 * lock boundaries. A fresh worker after every cut checks every winning row. */
export async function maintenance(seed: number) {
  let state = seed;
  function pick(n: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  }
  const stream: Stream = {
    profile: {
      app: "simulation",
      origin: "https://offline.test",
      owner: { kind: "account", id: "account" },
    },
    generation: 1,
    namespace: "notes",
    epoch: "one",
  };
  const disks = new Map<string, SimDisk>();
  function file(name: string) {
    if (!disks.has(name)) disks.set(name, new SimDisk());
    return disks.get(name)!;
  }
  function tab(between?: () => Promise<void>): Database {
    const files: Files = {
      withFile: cachedLogs(async (name) => file(name)),
      async exclusive(name, task) {
        const value = await task();
        if (!name.startsWith("compact:")) await between?.();
        return value;
      },
    };
    return (request) => dispatch(files, request, () => "writer");
  }
  const db = tab();
  await db({ op: "activate", profile: stream.profile, expected: 0 });
  const run = bind(db, stream);
  const expected = new Map<string, string | null>();
  let writes = 0;
  let cursor = 0;
  async function edit() {
    const key = "key/" + pick(10),
      value = pick(4) ? "revision/" + ++writes + "🌍" : null;
    await run({ op: "edit", edits: [{ key, value }], now: pick(50) });
    expected.set(key, value);
    if (!pick(3)) await run({ op: "checkpoint", cursor: ++cursor });
  }
  for (let i = 0; i < 8; i++) await edit();
  const indexed = pick(2);
  if (indexed) await db({ op: "compact", stream });
  const alternate = file(streamKey(stream) + (indexed ? "" : ".alternate"));
  const control = file(group(stream.profile));
  const fault = pick(6);
  const at = 2 + pick(2);
  if (fault === 1) alternate.budget = pick(2000);
  if (fault === 2) control.budget = pick(350);
  if (fault === 3) control.failFlush = true;
  if (fault === 4) alternate.failFlush = true;
  let boundary = 0,
    crashes = 0,
    tail = 0;
  const builder = tab(async () => {
    if (++boundary < 2) return;
    await edit();
    if (fault === 5 && boundary === at) throw new PowerLoss();
  });
  try {
    const report = await builder({ op: "compact", stream });
    tail = report.tailFrames;
  } catch (error) {
    if (!(error instanceof PowerLoss)) throw error;
    crashes++;
    for (const disk of disks.values()) {
      // Complete, torn or lost unflushed bytes. A truncated spare slot
      // cannot have been published if it was not successfully flushed.
      if (disk.size > disk.durableSize)
        disk.size = disk.durableSize + pick(disk.size - disk.durableSize + 1);
    }
  }
  // A cut beyond the last byte did not fire. Disarm it for recovery.
  for (const disk of disks.values()) {
    disk.budget = Infinity;
    disk.failFlush = false;
  }
  const sorted = [...expected.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  async function check() {
    const cold = bind(tab(), stream);
    const stats = await cold({ op: "stats" });
    strictEqual(stats.cursor, cursor);
    strictEqual(stats.pending, expected.size);
    strictEqual(stats.tombstones, sorted.filter(([, v]) => v === null).length);
    const rows = await cold({ op: "read" });
    deepStrictEqual(
      rows.map((r) => [r.key, r.isDeleted ? null : r.value]),
      sorted,
    );
    const pending = await cold({ op: "pending" });
    deepStrictEqual(
      pending.map((p) => p.key).sort(),
      sorted.map(([k]) => k),
    );
    strictEqual(
      stats.hlc.wallTimeMs,
      Math.max(...rows.map((r) => r.hlc.wallTimeMs)),
    );
    strictEqual(stats.rows + stats.tombstones, expected.size);
  }
  await check();
  await tab()({ op: "compact", stream });
  await check();
  return { crashes, tail, indexed, boundary };
}
