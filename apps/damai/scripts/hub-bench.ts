// Reproducible synthetic hub workload. Never opens DAMAI_HOME or a remote.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeText, newAsset, newNote } from "../src/vault/records";
import { backup, restoreBackup } from "./hub-backup";
import { digest, HubStore, MiB } from "./hub-db";
import { mirror } from "./hub-mirror";

process.umask(0o077);
const root = mkdtempSync(join(tmpdir(), "damai-bench-"));
const hub = new HubStore(join(root, "hub"));
const count = Number(process.env.DAMAI_BENCH_NOTES ?? 1000);
assert(Number.isSafeInteger(count) && count >= 1 && count <= 100_000);
const traces: Record<string, number[]> = {};
async function time<T>(name: string, fn: () => T | Promise<T>) {
  const start = performance.now();
  const result = await fn();
  (traces[name] ??= []).push(performance.now() - start);
  return result;
}

try {
  for (let index = 0; index < count; index += 128) {
    const batch = Array.from({ length: Math.min(128, count - index) }, (_, j) => {
      const i = index + j;
      return newNote(
        "Shelf" + Math.floor(i / 100) + "/" + i + ".md",
        "# Page " + i + "\n" + "Line of Markdown.\n".repeat(100),
        hub.actor,
      );
    });
    await hub.merge(batch);
  }
  const bytes = new Uint8Array(4 * MiB);
  const meta = { digest: digest(bytes), size: bytes.length, type: "application/octet-stream" };
  hub.putBlob(meta.digest, bytes);
  await hub.merge([newAsset("Pages.bin", meta, hub.actor)]);
  for (let pass = 0; pass < 3; pass++) {
    const target = join(root, "mirror" + pass);
    const archive = join(root, "archive" + pass);
    const cold = await time("initialMirror", () => mirror(hub, target));
    assert.equal(cold.written, count + 1);
    for (let i = 0; i < 5; i++) {
      const idle = await time("noChanges", () => mirror(hub, target));
      assert.equal(idle.written, 0);
      const row = hub.find("Shelf0/0.md");
      await hub.commit(row, await changeText(row.entry, row.entry.text + "!", hub.actor));
      const update = await time("oneChanged", () => mirror(hub, target));
      assert.equal(update.written, 1);
    }
    const written = await time("writeAndVerify", () => backup(hub, archive));
    const restored = await time("restore", () => restoreBackup(archive, join(root, "copy" + pass)));
    assert.equal(written.checksum, restored.checksum);
  }
  const medians = Object.fromEntries(
    Object.entries(traces).map(([key, values]) => [
      key,
      +values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2),
    ]),
  );
  console.log(
    JSON.stringify({
      bun: Bun.version,
      platform: process.platform,
      arch: process.arch,
      count,
      mediansMs: medians,
      tracesMs: traces,
    }),
  );
} finally {
  hub.close();
  rmSync(root, { recursive: true, force: true });
}
