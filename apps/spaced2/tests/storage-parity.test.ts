import { expect, test } from "bun:test";
import Dexie from "dexie";
import { installSync } from "@zsh-eng/local-sync/dexie";
import { RecordSyncStorage } from "@zsh-eng/local-sync";
import { SpacedDatabase } from "@/lib/db/persistence";
import { syncTables, toStoredOperation } from "@/lib/sync/records";

function clock() {
  let counter = 0;
  return (n: number) =>
    Array.from({ length: n }, () => ({ wallTimeMs: 12345, counter: counter++ }));
}

test("seeded offline edits compact to identical rows and wire bytes, then survive a late acknowledgement", async () => {
  const legacy = new Dexie(crypto.randomUUID());
  legacy.version(2).stores({
    operations: "id,type,timestamp",
    reviewLogOperations: "id,type,timestamp",
    _sync_outbox: "key",
    metadataKv: "key",
    reviewStats: "date",
  });
  installSync(legacy, syncTables, clock());
  const native = new SpacedDatabase(crypto.randomUUID(), clock());
  let seed = 0xabcdef;
  const draw = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  try {
    for (let batch = 0; batch < 100; batch++) {
      const rows = Array.from({ length: 1 + draw(20) }, () => {
        const cardId = String(draw(17));
        const timestamp = draw(100);
        return draw(2)
          ? toStoredOperation({
              type: "updateDeckCard",
              payload: { deckId: "one", cardId, present: draw(2) === 1 },
              timestamp,
            })
          : toStoredOperation({
              type: "cardContent",
              payload: { cardId, front: "α" + timestamp, back: "beta" },
              timestamp,
            });
      });
      await legacy.table("operations").bulkPut(rows);
      await native.save(rows);
      if (batch % 10 === 0) {
        native.close();
        await native.open();
      }
    }
    const sent = await native.pending();
    expect(sent).toEqual(await legacy.table("_sync_outbox").toArray());
    expect(await native.operations.toArray()).toEqual(await legacy.table("operations").toArray());
    native.close();
    // Open an actual previous-version database without rebuilding its queue.
    const upgraded = new SpacedDatabase(legacy.name, clock());
    const raw = new SpacedDatabase(legacy.name);
    const storage = new RecordSyncStorage({ db: raw, tables: syncTables });
    try {
      expect(await storage.getPendingChanges()).toEqual(sent);
      const latest = toStoredOperation({
        type: "cardContent",
        payload: { cardId: "1", front: "edited offline", back: "new" },
        timestamp: 500,
      });
      await upgraded.save([latest]);
      const winners = storage.prepareRemoteRecords(
        sent.map((change, index) => ({ ...change, deviceId: "device", serverSeq: index + 1 })),
      );
      expect(await storage.reconcilePushResults(sent, winners)).toBe(sent.length - 1);
      expect(await raw.operations.get(latest.id)).toEqual(latest);
      expect((await raw.pending()).map((row) => JSON.parse(row.value))).toEqual([latest]);
    } finally {
      upgraded.close();
      raw.close();
    }
  } finally {
    await native.delete();
    await legacy.delete();
  }
});
