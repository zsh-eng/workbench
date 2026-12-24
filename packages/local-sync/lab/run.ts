import { readFileSync, writeFileSync } from "node:fs";
import { generate, simulate, shrink, type Schedule } from "./simulator.js";

const args = process.argv.slice(2);
function option(name: string) {
  const i = args.indexOf("--" + name);
  if (i < 0) return;
  if (!args[i + 1] || args[i + 1]!.startsWith("--"))
    throw new Error("Missing " + name);
  return args[i + 1]!;
}
function number(name: string, fallback: number) {
  const v = Number(option(name) ?? fallback);
  if (!Number.isSafeInteger(v) || v < 1) throw new Error("Invalid " + name);
  return v;
}
const replay = option("replay"),
  output = option("trace");
const input = replay ? JSON.parse(readFileSync(replay, "utf8")) : undefined;
if (replay && !Array.isArray(input?.schedule))
  throw new Error("Expected a trace with a schedule");
const seed = input?.seed ?? number("seed", 1);
const runs = replay ? 1 : number("runs", 1);
const steps = number("steps", 100);
if (runs > 1 && output) throw new Error("Choose one run for --trace");
const totals: Record<string, number> = {};
for (let i = 0; i < runs; i++) {
  const schedule: Schedule = input?.schedule ?? generate(seed + i, steps);
  const trace: string[] = [];
  try {
    const result = simulate(schedule, output ? trace : undefined);
    if (output)
      writeFileSync(
        output,
        JSON.stringify({ seed: seed + i, schedule, trace, result }, null, 2),
      );
    for (const [key, n] of Object.entries(result))
      totals[key] = (totals[key] ?? 0) + n;
  } catch (error) {
    const reduced = shrink(schedule, (trial) => {
      try {
        simulate(trial);
        return false;
      } catch (e) {
        return String(error) === String(e);
      }
    });
    const path = output ?? "sync-failure-" + (seed + i) + ".json";
    const events: string[] = [];
    try {
      simulate(reduced, events);
    } catch {
      /* report original error below */
    }
    writeFileSync(
      path,
      JSON.stringify(
        {
          seed: seed + i,
          schedule: reduced,
          trace: events,
          error: String(error),
        },
        null,
        2,
      ),
    );
    console.error("Replay with --replay", path);
    throw error;
  }
}
console.log(
  JSON.stringify({ seed, runs, steps: replay ? undefined : steps, ...totals }),
);
