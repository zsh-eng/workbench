import { maintenance } from "./maintenance.js";

const first = Number(process.argv[2] ?? 1);
const runs = Number(process.argv[3] ?? 1000);
if (
  ![first, runs].every((n) => Number.isSafeInteger(n) && n > 0) ||
  !Number.isSafeInteger(first + runs)
)
  throw Error("Expected a positive seed and schedule count");
const result = { first, runs, crashes: 0, tail: 0, indexed: 0, boundary: 0 };
for (let i = 0; i < runs; i++) {
  try {
    const sample = await maintenance(first + i);
    for (const key of ["crashes", "tail", "indexed", "boundary"] as const)
      result[key] += sample[key];
  } catch (error) {
    console.error(
      "Replay with bun packages/local-sync/lab/run-maintenance.ts " +
        (first + i) +
        " 1",
    );
    throw error;
  }
}
console.log(JSON.stringify(result));
