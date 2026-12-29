import { cpus } from "node:os";
import { SearchIndex, type SearchDocument, type SearchOptions } from "./src";

// Fixed vocabulary and deterministic paragraph positions. No corpus files,
// account data or network. Chosen queries have identical word/substring hits.
function corpus(count: number): SearchDocument[] {
  return Array.from({ length: count }, (_, doc) => ({
    id: String(doc),
    title: "Collected essays " + doc,
    passages: Array.from({ length: 100 }, (_, p) => {
      const i = doc * 100 + p;
      const topic =
        i % 397 === 0
          ? "industrial revolution"
          : i % 13 === 0
            ? "climate policy"
            : i % 17 === 0
              ? "industrial policy"
              : "local history";
      const country = i % 929 === 0 ? "US" : "us";
      return {
        id: String(p),
        offset: p * 500,
        text:
          "The aim of the collection is to help " +
          country +
          " understand the history of " +
          topic +
          ". " +
          "From the archives of the city and the correspondence of residents, we reconstruct the changes in everyday life. " +
          "Record " +
          i +
          " belongs to volume " +
          doc +
          ".",
      };
    }),
  }));
}

const documents = corpus(Number(process.env.SEARCH_BENCH_DOCUMENTS ?? 300));
const queries: [string, SearchOptions][] = [
  ["missing", {}],
  ['"industrial revolution"', {}],
  ["industrial policy", {}],
  ["climate", {}],
  ["US", { caseSensitive: true }],
  ['"of the"', {}],
  ["the", {}],
];
const traceEvents: { name: string; ts: number; dur: number; pid: number; tid: number; ph: "X" }[] =
  [];
function time<T>(name: string, fn: () => T) {
  const start = performance.now();
  const value = fn();
  const ms = performance.now() - start;
  traceEvents.push({ name, ts: start * 1000, dur: ms * 1000, pid: 1, tid: 1, ph: "X" });
  return { ms, value };
}
const { ms: buildMs, value: index } = time("build", () => new SearchIndex(documents));
const updates = documents.slice(0, 21).map((doc) => time("upsert", () => index.upsert(doc)).ms);
function stats(times: number[]) {
  times.sort((a, b) => a - b);
  return {
    medianMs: +times[Math.floor(times.length / 2)]!.toFixed(3),
    p95Ms: +times[Math.ceil(0.95 * times.length) - 1]!.toFixed(3),
  };
}
const results = [];
for (const [query, options] of queries) {
  const run = (mode: "words" | "substring") =>
    index.search(query, { ...options, mode, limit: 10, perDocument: 2 });
  const expected = run("substring");
  if (JSON.stringify(expected) !== JSON.stringify(run("words")))
    throw new Error("Result mismatch for " + query);
  const timings = { words: [] as number[], substring: [] as number[] };
  for (let i = 0; i < 15; i++) {
    const modes = ["words", "substring"] as const;
    for (const mode of i % 2 ? [...modes].reverse() : modes) {
      const { ms } = time(mode + " " + query, () => run(mode));
      timings[mode].push(ms);
    }
  }
  results.push({
    query,
    total: expected.total,
    indexed: stats(timings.words),
    scan: stats(timings.substring),
  });
}
console.log(
  JSON.stringify(
    {
      runtime: "Bun " + Bun.version,
      cpu: cpus()[0]?.model,
      ...index.stats(),
      buildMs,
      upsert: stats(updates),
      results,
    },
    null,
    2,
  ),
);
if (process.env.SEARCH_TRACE)
  await Bun.write(process.env.SEARCH_TRACE, JSON.stringify({ traceEvents }));
