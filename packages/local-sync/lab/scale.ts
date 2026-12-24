/** Convert a successful Playwright line report to portable measurements.
 * No host paths, user agents or record contents are retained. */
import { readFileSync } from "node:fs";

const path = process.argv[2];
if (!path) throw new Error("Pass the OPFS scale log path");
const log = readFileSync(path, "utf8");
if (!/\d+ passed/.test(log) || /\d+ failed/.test(log))
  throw new Error("Incomplete run");

type Sample = {
  browserName: string;
  version: string;
  model: string;
  total: number;
  priority: number;
  wireBytes: number;
  writes: number[];
  logOpen: Open[];
  indexedOpen: Open[];
  indexed: Read[];
  inMemory: Read[];
  compact: {
    before: number;
    after: number;
    indexBytes: number;
    reclaimed: boolean;
  };
  compactMs: number;
  hotEdits: number[];
  emptyRead: number[];
  outboxMs: number;
  tailOpen: Open;
};
type Open = { ready: number; metadata: number; useful: number; bytes: number };
type Read = { n: number; idb: number[]; opfs: number[]; repeat: number[] };
type Calibration = {
  browserName: string;
  samples: {
    sequential64MiB: { ms: number[] };
    random8KiB500: { ms: number[] };
    crc16MiB: { ms: number[] };
    parse32000: { ms: number[] };
    copy: number[];
    ping: number[];
  };
};
function records<T>(tag: string): T[] {
  return log
    .split("\n")
    .filter((s) => s.startsWith(tag + " "))
    .map((s) => JSON.parse(s.slice(tag.length + 1)));
}
function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i]! : (sorted[i]! + sorted[i - 1]!) / 2;
}
const cal = records<Calibration>("CALIBRATION");
const results = records<Sample>("SCALE").map((run) => {
  const { writes, ...trace } = run;
  if (writes.length * 500 !== run.total || !run.compact.reclaimed)
    throw new Error("Incomplete load");
  const times = cal.find((c) => c.browserName === run.browserName)!.samples;
  const sumMs = writes.reduce((sum, value) => sum + value, 0);
  const sequential = (64 * 1024 ** 2) / median(times.sequential64MiB.ms);
  const crc = (16 * 1024 ** 2) / median(times.crc16MiB.ms);
  const open = median(run.indexedOpen.map((v) => v.useful));
  const replay = median(run.logOpen.map((v) => v.useful));
  const startup = median(run.indexedOpen.map((v) => v.ready));
  const copy = Math.max(0, median(times.copy) - median(times.ping));
  const empty = median(run.emptyRead);
  const fixed = empty + copy;
  // Warm OS cache. Model one 8 KiB read per key and one 500-record reply.
  // Excludes key lookup, key transport, index parsing and block metadata CRC.
  const point500 =
    fixed +
    median(times.random8KiB500.ms) +
    median(times.parse32000.ms) / 64 +
    (run.wireBytes * 500) / run.total / crc;
  const dir = run.compact.indexBytes;
  const budget = {
    modelOpenMs: startup + dir / sequential + dir / crc + fixed,
    model500Ms: point500,
    model500RowsPerSecond: 500000 / point500,
    replayReadAndCrcMs: run.compact.before * (1 / sequential + 1 / crc),
    idealTransfer100MbpsMs: (run.wireBytes * 8) / 100000,
    crossoverMbps: (run.wireBytes * 8) / sumMs / 1000,
  };
  return {
    ...trace,
    apply: {
      pages: writes.length,
      sumMs,
      medianMs: median(writes),
      p95Ms: writes.slice().sort((a, b) => a - b)[
        Math.ceil(writes.length * 0.95) - 1
      ],
    },
    budget,
    summary: {
      replayMs: replay,
      indexedMs: open,
      openRatio: replay / open,
      reads: run.indexed.map(({ n, idb, opfs, repeat }) => ({
        n,
        idb: median(idb),
        first: median(opfs),
        repeat: median(repeat),
      })),
    },
  };
});
if (new Set(results.map((d) => d.browserName + "-" + d.model)).size !== 4)
  throw new Error("Expected two workloads on both browsers");
console.log(
  JSON.stringify(
    { calibration: cal, results },
    (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v),
    2,
  ),
);
