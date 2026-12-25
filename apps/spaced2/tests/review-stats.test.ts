import { expect, test } from "bun:test";
import Dexie from "dexie";
import { createEmptyCard, Rating } from "ts-fsrs";
import { SpacedDatabase } from "@/lib/db/persistence";
import {
  readReviewDays,
  rebuildReviewDays,
  studyZone,
} from "@/lib/db/review-stats";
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
  const old = new Dexie(name);
  old.version(1).stores({
    operations: "id,type,timestamp",
    reviewLogOperations: "id,type,timestamp",
    _sync_outbox: "key",
    metadataKv: "key",
  });
  await old
    .table("reviewLogOperations")
    .bulkPut([log("a", 3), log("b", 4), undo("c")]);
  old.close();
  const db = new SpacedDatabase(name, true);
  const raw = new SpacedDatabase(name);
  const zone = studyZone();
  async function check() {
    const logs = processReviewLogOperations(
      await raw.reviewLogOperations.toArray(),
    );
    expect(await readReviewDays(db, zone)).toEqual(sampleDays(logs));
  }
  try {
    expect(await readReviewDays(db, zone)).toBeNull();
    await Promise.all([db, raw].map((conn) => rebuildReviewDays(conn, zone)));
    await check();
    await old.open();
    await old.table("reviewLogOperations").put(log("legacy", 14));
    await db.reviewLogOperations.put(log("c", 9));
    expect(await readReviewDays(db, zone)).toBeNull();
    await rebuildReviewDays(db, zone);
    await check();
    await old.table("reviewLogOperations").put(undo("legacy"));
    expect(await readReviewDays(db, zone)).toBeNull();
    await rebuildReviewDays(db, zone);
    await check();
    await raw.reviewLogOperations.bulkPut([
      undo("c", false),
      log("a", 5),
      undo("b"),
    ]);
    await check();
    await db.reviewLogOperations.bulkPut([
      undo("c"),
      undo("c", false),
      log("a", 5),
    ]);
    await check();
    await expect(
      Promise.resolve(
        db.transaction("rw", db.reviewLogOperations, async () => {
          await db.reviewLogOperations.put(undo("a"));
          throw new Error("rollback");
        }),
      ),
    ).rejects.toThrow("rollback");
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
