import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store";
import { verifyMirror } from "../src/verify-replica";

test("offline replica check preserves the SQLite backup, including filtered cursors", async () => {
  const directory = mkdtempSync(join(tmpdir(), "wb-verify-"));
  const store = new Store(directory);
  try {
    const scope = {
      origin: "https://mirror.test",
      userId: "u",
      epoch: "one",
      namespace: "reader",
    };
    const state = store.state("reader", "filtered");
    state.write({ ...state.read()!, scope });
    store.apply(
      "reader",
      Array.from({ length: 523 }, (_, i) => ({
        key: JSON.stringify(["books", String(i)]),
        value: "secret-value" + i,
        deviceId: "local",
        schemaVersion: 1,
        isDeleted: i % 10 === 0,
        hlc: { wallTimeMs: 10, counter: i },
        serverSeq: i + 1,
      })),
      state,
      523,
    );
    const before = store.summary();
    const command = Bun.spawnSync([
      process.execPath,
      join(import.meta.dir, "../src/cli.ts"),
      "db",
      "verify-replica",
      "--data-dir",
      directory,
      "--namespace",
      "reader",
      "--json",
    ]);
    expect(command.exitCode).toBe(0);
    expect(command.stdout.toString()).not.toContain("secret-value");
    expect(JSON.parse(command.stdout.toString())).toMatchObject([
      { namespace: "reader", checked: 523, tombstones: 53, rows: 470 },
    ]);
    expect(store.summary()).toEqual(before);
    await expect(verifyMirror(directory, ["spaced"])).rejects.toThrow("absent");
    store.db.exec("UPDATE scopes SET user_id='different'");
    await expect(verifyMirror(directory)).rejects.toThrow("scope mismatch");
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
