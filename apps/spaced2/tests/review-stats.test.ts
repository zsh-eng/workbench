import { expect, test } from "bun:test";
import { IndexedRecords, result } from "@zsh-eng/local-sync/indexed";
import { createEmptyCard, Rating } from "ts-fsrs";
import { SpacedDatabase } from "@/lib/db/persistence";
import { readReviewDays, rebuildReviewDays, studyZone } from "@/lib/db/review-stats";
import {
  gradeCard,
  reviewLogToReviewLogOperation,
  processReviewLogOperations,
} from "@/lib/review/review";
import { toStoredOperation } from "@/lib/sync/records";
import { sampleDays } from "@/elements/stats-fixture";

function log(id: string, hour: number) {
  const date = new Date(2026, 2, 7, hour);
  const op = reviewLogToReviewLogOperation(
    gradeCard(createEmptyCard(date), Rating.Good, date).reviewLog,
    "card",
    230,
  );
  op.payload.id = id;
  return toStoredOperation(op);
}
const undo = (id: string, deleted = true) =>
  toStoredOperation({
    type: "reviewLogDeleted",
    payload: { reviewLogId: id, deleted },
    timestamp: 1,
  });

test("v1 history survives upgrade and local, remote and aborted changes agree with a full recount", async () => {
  const name = crypto.randomUUID();
  const v1 = new IndexedRecords(name, 10, {
    operations: "id,type,timestamp",
    reviewLogOperations: "id,type,timestamp",
    _sync_outbox: "key",
    metadataKv: "key",
  });
  await v1.table<unknown>("reviewLogOperations").bulkPut([log("a", 3), log("b", 4), undo("c")]);
  v1.close();
  const old = new IndexedRecords(name);
  const db = new SpacedDatabase(name, (n) =>
    Array.from({ length: n }, (_, counter) => ({ wallTimeMs: Date.now(), counter })),
  );
  const raw = new SpacedDatabase(name);
  const zone = studyZone();
  async function check() {
    if (!(await readReviewDays(db, zone))) expect(await rebuildReviewDays(db, zone)).toBe(true);
    const logs = processReviewLogOperations(await raw.reviewLogOperations.toArray());
    expect(await readReviewDays(db, zone)).toEqual(sampleDays(logs));
  }
  try {
    expect(await readReviewDays(db, zone)).toBeNull();
    await Promise.all([db, raw].map((conn) => rebuildReviewDays(conn, zone)));
    await check();
    await old.open();
    await old.table<unknown>("reviewLogOperations").put(log("legacy", 14));
    await db.reviewLogOperations.put(log("c", 9));
    expect(await readReviewDays(db, zone)).toBeNull();
    await rebuildReviewDays(db, zone);
    await check();
    await old.table<unknown>("reviewLogOperations").put(undo("legacy"));
    expect(await readReviewDays(db, zone)).toBeNull();
    await rebuildReviewDays(db, zone);
    await check();
    await raw.reviewLogOperations.bulkPut([undo("c", false), log("a", 5), undo("b")]);
    await check();
    await db.reviewLogOperations.bulkPut([undo("c"), undo("c", false), log("a", 5)]);
    await check();
    // Force a synchronous clone error after queuing changes to the summary.
    await expect(db.save([{ ...undo("a"), invalid: () => {} }])).rejects.toThrow();
    await check();
    expect(await raw._sync_outbox.count()).toBe(3);
    await raw.reviewLogOperations.bulkPut(
      Array.from({ length: 500 }, (_, i) => log(String(i), i % 24)),
    );
    expect(await readReviewDays(db, zone)).toBeNull();
    await rebuildReviewDays(db, zone);
    await check();
    expect(await readReviewDays(db, "another zone")).toBeNull();
    await raw.reviewLogOperations.clear();
    expect(await readReviewDays(db, zone)).toBeNull();
    await rebuildReviewDays(raw, zone);
    await check();
  } finally {
    old.close();
    db.close();
    await raw.delete();
  }
});

// Interleave another writer only after a page's transaction has completed.
// This is the same database interface used by the real worker.
class ControlledWorker extends SpacedDatabase {
  afterPage?: () => Promise<void>;
  pages = 0;
  override async run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
    changed?: Set<string>,
  ): Promise<T> {
    const value = await super.run(stores, mode, work, changed);
    if (mode === "readonly" && stores.includes("reviewLogOperations") && Array.isArray(value)) {
      this.pages++;
      const fn = this.afterPage;
      this.afterPage = undefined;
      await fn?.();
    }
    return value;
  }
}

test("a same-count replacement during a paged build invalidates it, then an undo needs no scan", async () => {
  const db = new SpacedDatabase(crypto.randomUUID());
  const worker = new ControlledWorker(db.name);
  const zone = studyZone();
  try {
    const first = log("a", 5);
    await db.reviewLogOperations.bulkPut(
      Array.from(
        { length: 2050 },
        (_, i) =>
          ({
            ...first,
            id: JSON.stringify(["reviewLog", String(i)]),
            payload: { ...first.payload, id: String(i) },
          }) as typeof first,
      ),
    );
    worker.afterPage = () => db.reviewLogOperations.put(log("0", 3));
    expect(await rebuildReviewDays(worker, zone)).toBe(false);
    expect(worker.pages).toBe(1);
    expect(await readReviewDays(db, zone)).toBeNull();
    expect(await rebuildReviewDays(worker, zone)).toBe(true);
    expect(worker.pages).toBe(4);
    await db.reviewLogOperations.put(undo("0"));
    expect(await rebuildReviewDays(worker, zone)).toBe(true);
    expect(worker.pages).toBe(4);
    expect((await readReviewDays(db, zone))?.map((d) => d.total)).toEqual([2049]);
  } finally {
    worker.close();
    await db.delete();
  }
});

test("previous v2 writer invalidates a pending delta when it replaces an existing ID", async () => {
  const db = new SpacedDatabase(crypto.randomUUID());
  const zone = studyZone();
  try {
    await db.reviewLogOperations.put(log("a", 4));
    await rebuildReviewDays(db, zone);
    await db.reviewLogOperations.put(log("b", 5));
    await db.run(["reviewStats", "reviewLogOperations"], "readwrite", async (tx) => {
      const stats = tx.objectStore("reviewStats");
      const header = await result(stats.get("!zone"));
      // Simulate the zone check in the previous v2 writer.
      if (header && "zone" in header && header.zone !== zone) stats.delete("!zone");
      tx.objectStore("reviewLogOperations").put(log("a", 1));
    });
    await rebuildReviewDays(db, zone);
    expect((await readReviewDays(db, zone))?.map((d) => d.total)).toEqual([1, 1]);
  } finally {
    await db.delete();
  }
});

test("seeded grade, undo, sync, restart and concurrent rollup schedules agree with a fresh fold", async () => {
  for (const seed of [19, 511, 20261226]) {
    let state = seed;
    const pick = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state * n) / 2 ** 32);
    };
    const db = new SpacedDatabase(crypto.randomUUID());
    let peer = new SpacedDatabase(db.name);
    const zone = studyZone();
    async function verify() {
      await Promise.all([rebuildReviewDays(db, zone), rebuildReviewDays(peer, zone)]);
      const visible = processReviewLogOperations(await db.reviewLogOperations.toArray());
      expect(await readReviewDays(peer, zone)).toEqual(sampleDays(visible));
    }
    try {
      await verify();
      for (let step = 0; step < 180; step++) {
        const batch = Array.from({ length: pick(22) === 0 ? 35 : 1 + pick(4) }, () => {
          const id = String(pick(31));
          if (pick(3) === 0) return undo(id, pick(2) === 0);
          const row = log(id, pick(24));
          if (row.type !== "reviewLog") throw new Error("Expected grade");
          row.payload.review = new Date(2026, pick(2) ? 2 : 10, 1 + pick(12), pick(6), pick(60));
          row.payload.duration = pick(120001);
          row.payload.state = (["New", "Learning", "Review", "Relearning"] as const)[pick(4)];
          row.payload.grade = (["Again", "Hard", "Good", "Easy"] as const)[pick(4)];
          return row;
        });
        if (pick(2)) await db.reviewLogOperations.bulkPut(batch);
        else
          await peer.write(["reviewLogOperations"], async (tx) => {
            await tx.put("reviewLogOperations", batch);
          });
        expect(await readReviewDays(db, zone)).toBeNull();
        if (!pick(17)) {
          peer.close();
          peer = new SpacedDatabase(db.name);
        }
        if (!pick(60)) await db.clearRecords();
        // First exceed the queue bound. Afterwards drain on a seeded schedule.
        if (step >= 35 && !pick(4)) await verify();
      }
      await verify();
    } finally {
      peer.close();
      await db.delete();
    }
  }
}, 20000);
