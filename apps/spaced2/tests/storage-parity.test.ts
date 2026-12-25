import { expect, test } from "bun:test";
import { RecordSyncStorage } from "@zsh-eng/local-sync";
import { SpacedDatabase } from "@/lib/db/persistence";
import { syncTables, toStoredOperation } from "@/lib/sync/records";

function clock() {
  let counter = 0;
  return (n: number) =>
    Array.from({ length: n }, () => ({ wallTimeMs: 12345, counter: counter++ }));
}

test("seeded offline edits compact to identical rows and wire bytes, then survive a late acknowledgement", async () => {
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
      await native.save(rows);
      if (batch % 10 === 0) {
        native.close();
        await native.open();
      }
    }
    const sent = await native.pending();
    // Golden digest from the previous adapter, including field order and HLCs.
    const snapshot = JSON.stringify([sent, await native.operations.toArray()]);
    expect(new Bun.CryptoHasher("sha256").update(snapshot).digest("hex")).toBe(
      "451f70daf0dd3380e60f810987eeaae259fff0c672e341907c1ffa670f7b8cf3",
    );
    native.close();
    const upgraded = new SpacedDatabase(native.name, clock());
    const raw = new SpacedDatabase(native.name);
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
  }
});
