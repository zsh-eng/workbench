// From Workbench root, bun apps/damai/scripts/bench-search.ts [number-of-notes]
// Entirely synthetic. No file enumeration, asset payloads or network access.
import { deepStrictEqual, ok } from "node:assert/strict";
import { cpus } from "node:os";
import { VaultIndex, type SearchEntry } from "../src/search";
import { fold } from "../src/search/text";

const count = Number(process.argv[2] ?? 4500);
ok(Number.isSafeInteger(count) && count >= 200 && count <= 100000);
const assets = Math.ceil(count * 0.6);
const topics = [
  "Raft",
  "Scheduling",
  "Data placement",
  "Cloud storage",
  "Literature",
  "Travel",
  "研究",
  "Café",
];
const words = (
  "a bounded queue keeps the service responsive when clients arrive together and changes are pending " +
  "without a second worker writes never block local updates only an index is rebuilt on the next run " +
  "prepare snapshot connection version document device meeting agenda sample line store disk retry"
).split(" ");
let seed = 711;
function random(n: number) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return Math.floor((seed / 4294967296) * n);
}
function file(i: number): SearchEntry {
  if (i >= count)
    return { id: "asset" + i, path: "Images/Slide " + i + ".jpg", text: "", updatedAt: i };
  const topic = topics[i % topics.length]!;
  const lines = [
    "# " + topic + " " + i + "\n",
    "See [[Note " +
      ((i + 1) % count) +
      "]] ![[Slide " +
      (count + (i % assets)) +
      ".jpg|300]] #study/group" +
      (i % 37) +
      "\n",
  ];
  for (let j = 0; j < 24; j++) {
    const paragraph = Array.from({ length: 20 }, () => words[random(words.length)]!).join(" ");
    lines.push(paragraph + (j === i % 24 ? " marker-" + String(i).padStart(6, "0") : "."));
  }
  return {
    id: String(i),
    path: topic + "/Note " + i + ".md",
    text: lines.join("\n\n"),
    updatedAt: i,
  };
}
const entries = Array.from({ length: count + assets }, (_, i) => file(i));
const index = new VaultIndex();
const start = performance.now();
index.replace(entries);
const buildMs = performance.now() - start;
const flat = entries.map((row) => ({ id: row.id, value: fold(row.text) }));
function measurements(work: () => void, runs = 80) {
  const values: number[] = [];
  for (let i = -8; i < runs; i++) {
    const start = performance.now();
    work();
    if (i >= 0) values.push(performance.now() - start);
  }
  values.sort((a, b) => a - b);
  return {
    p50: +values[Math.floor(runs / 2)]!.toFixed(3),
    p95: +values[Math.floor(runs * 0.95)]!.toFixed(3),
  };
}
const needles = Array.from(
  { length: 80 },
  () => "marker-" + String(random(count)).padStart(6, "0"),
);
const brute = (needle: string) =>
  flat.filter((row) => row.value.includes(needle)).map((row) => row.id);
const indexed = (needle: string) => index.search("body:" + needle).map((r) => r.id);
for (const query of needles) deepStrictEqual(indexed(query), brute(query));
let i = 0;
const next = () => needles[i++ % needles.length]!;
const timings = {
  indexedUnique: measurements(() => indexed(next())),
  bruteUnique: measurements(() => brute(next())),
  common: measurements(() => index.search("queue")),
  short: measurements(() => index.search("a")),
  absent: measurements(() => index.search("definitelymissing")),
  tagAndPath: measurements(() => index.search("tag:study/group3 path:raft")),
  multiWord: measurements(() => index.search('"next run" pending -path:Travel')),
  quickOpen: measurements(() => index.search("dspl", { mode: "open" })),
  backlinks: measurements(() => index.backlinks(String(random(count)))),
  edit: measurements(() => {
    const row = entries[random(count)]!;
    index.update([{ ...row, text: row.text + " updated " + i++ }]);
  }),
};
console.log(
  JSON.stringify(
    {
      runtime: process.versions.bun ? "Bun " + process.versions.bun : process.version,
      cpu: cpus()[0]?.model,
      notes: count,
      assets,
      textMiB: +(entries.reduce((sum, e) => sum + Buffer.byteLength(e.text), 0) / 1048576).toFixed(
        2,
      ),
      coldBuildMs: +buildMs.toFixed(1),
      verifiedAgainstBrute: needles.length,
      milliseconds: timings,
    },
    null,
    2,
  ),
);
