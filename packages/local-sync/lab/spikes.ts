// Pair each serial trial's browser trace with its timings. Save the slowest
// edit per phase, including overlapping top-level GC events. Nested V8
// events describe the same pauses and must not be added to the totals.
import { readFileSync } from "node:fs";

interface Collection {
  phase: string;
  worker: string;
  event: string;
  start: number;
  ms: number;
}

interface Phase {
  phase: string;
  elapsed: number;
  count: number;
  worst?: number;
  slow?: { elapsed: number; ms: number }[];
}

function read(path: string) {
  const runs = [];
  let events: Collection[] | undefined;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.includes("WORKERS [")) {
      if (events) throw Error("Unmatched browser trace");
      events = JSON.parse(line.split("WORKERS ")[1]!);
    }
    if (!line.includes("MAINTENANCE {")) continue;
    if (!events) throw Error("Need OPFS_TRACE=1 and a serial Chromium run");
    const trace = events;
    events = undefined;
    const { total, samples } = JSON.parse(line.split("MAINTENANCE ")[1]!);
    const phases = (samples as Phase[]).map(({ slow, ...phase }) => {
      const worst = slow?.[0];
      if (phase.count && (!worst || worst.ms !== phase.worst))
        throw Error("Missing slowest edit");
      const overlap =
        worst &&
        trace.filter(
          (e) =>
            e.phase === phase.phase &&
            ["MajorGC", "MinorGC"].includes(e.event) &&
            e.start < worst.elapsed + worst.ms &&
            e.start + e.ms > worst.elapsed,
        );
      return { ...phase, slowestEdit: worst, overlap };
    });
    runs.push({ total, phases });
  }
  if (!runs.length || events) throw Error("Incomplete maintenance trace");
  return runs;
}

const runs = process.argv.slice(2).flatMap(read);
if (!runs.length) throw Error("Pass one or more OPFS trace logs");
console.log(
  JSON.stringify(
    runs,
    (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v),
    2,
  ),
);
