// Standalone, synthetic Mac filesystem benchmark. No external files or server.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { FolderStore } from "./folder-store";

const count = Number(process.argv[2] ?? 2500);
assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 100000);
const root = mkdtempSync(join(tmpdir(), "damai-folder-bench-"));
const timings: Record<string, number[]> = {};
async function measure<T>(name: string, run: () => T | Promise<T>) {
  const start = performance.now();
  const result = await run();
  (timings[name] ??= []).push(performance.now() - start);
  return result;
}
try {
  for (let i = 0; i < count; i++) {
    const dir = join(root, String(i % 25));
    if (i < 25) mkdirSync(dir);
    writeFileSync(join(dir, i + ".md"), "# " + i + "\n" + "x".repeat(1018) + "\n");
  }
  for (let pass = 0; pass < 6; pass++) {
    const store = new FolderStore(root);
    try {
      const page = await measure("firstScan", () => store.changes(0, true));
      assert.equal(page.items.length, count);
      const data = await measure("serialize", () => JSON.stringify(page));
      assert.ok(data.length > count * 1024);
      const full = await measure("verify", () => store.changes(page.cursor, true));
      assert.deepEqual(full.items, []);
      let note = page.items[0],
        cursor = full.cursor;
      for (let i = 0; i < 25; i++) {
        assert.equal((await measure("idle", () => store.changes(cursor))).items.length, 0);
        note = await measure("save", () =>
          store.commit({ entry: { ...note, text: note.text + "a" }, revision: note.revision }),
        );
        const pull = await measure("singleChange", () => store.changes(cursor));
        assert.deepEqual(pull.items, [note]);
        cursor = pull.cursor;
      }
    } finally {
      store.close();
    }
  }
  console.log(
    JSON.stringify(
      {
        notes: count,
        mac: cpus()[0].model,
        bun: Bun.version,
        ms: Object.fromEntries(
          Object.entries(timings).map(([name, values]) => {
            values.sort((a, b) => a - b);
            const at = (q: number) => Number(values[Math.ceil(q * values.length) - 1].toFixed(4));
            return [name, { n: values.length, p50: at(0.5), p95: at(0.95) }];
          }),
        ),
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
