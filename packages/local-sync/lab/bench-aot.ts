import { execFileSync } from "node:child_process";
import { arch, cpus, platform, tmpdir } from "node:os";
import { mkdtempSync, statSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Run with the same Bun 1.5 binary for both modes. Include process startup.
const dir = mkdtempSync(join(tmpdir(), "sync-aot-"));
const exe = join(dir, "simulate");
const cli = fileURLToPath(new URL("./run.ts", import.meta.url));
const begin = performance.now();
execFileSync(process.execPath, ["compile", cli, "--outfile", exe], {
  stdio: ["ignore", "ignore", "inherit"],
});
const buildMs = performance.now() - begin;
const trials = [];
try {
  for (const runs of [1, 200]) {
    let reference: string | undefined;
    for (let round = 0; round < 6; round++) {
      for (const aot of round % 2 ? [true, false] : [false, true]) {
        const args = ["--seed", "42", "--steps", "100", "--runs", String(runs)];
        const start = performance.now();
        const out = execFileSync(
          aot ? exe : process.execPath,
          aot ? args : [cli, ...args],
          { encoding: "utf8" },
        );
        const ms = performance.now() - start;
        if (out !== (reference ??= out)) throw new Error("AOT results differ");
        trials.push({ round, runs, aot, ms: Math.round(ms * 10) / 10 });
      }
    }
  }
  console.log(
    JSON.stringify(
      {
        bun: process.versions.bun,
        os: platform(),
        arch: arch(),
        cpu: cpus()[0]?.model,
        buildMs,
        bytes: statSync(exe).size,
        trials,
      },
      null,
      2,
    ),
  );
} finally {
  unlinkSync(exe);
  rmdirSync(dir);
}
