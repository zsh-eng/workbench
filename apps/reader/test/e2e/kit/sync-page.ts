import type { Page } from "@playwright/test";
import { join } from "node:path";

// kit time alternates the two real adapters in ABBA blocks. Use a multiple
// of four for warmup and runs. See local-sync/docs/ENGINE.md for setup.
const order = ["before", "after", "after", "before"];
let round = 0;

export default async function syncPage({ page }: { page: Page }) {
  if (!round) {
    const dir = process.env.SYNC_COMPARE_DIR;
    if (!dir)
      throw new Error("Set SYNC_COMPARE_DIR to the two browser bundles");
    for (const version of ["before", "after"])
      await page.route("**/timing-" + version + ".js", (route) =>
        route.fulfill({
          path: join(dir, version + ".js"),
          contentType: "text/javascript",
        }),
      );
  }
  return page.evaluate(
    async (version) => {
      const path = "/src/lib/sync-v2/db.ts";
      const { EPUBReaderSyncV2DB } = await import(path);
      const { DexieSyncStorage } = await import("/timing-" + version + ".js");
      // Reuse the database to keep schema creation out of the comparison.
      // The kit gives each browser a fresh profile.
      const fixture = window as Window & {
        timingDatabase?: InstanceType<typeof EPUBReaderSyncV2DB>;
      };
      const db = (fixture.timingDatabase ??= new EPUBReaderSyncV2DB(
        "timing-" + crypto.randomUUID(),
      ));
      await db.open();
      await db.notes.clear();
      const storage = new DexieSyncStorage({
        db,
        tables: { notes: { schemaVersion: 1 } },
      });
      const records = Array.from({ length: 500 }, (_, i) => {
        const id = "note-" + i;
        return {
          key: JSON.stringify(["notes", id]),
          value: JSON.stringify({
            id,
            bookId: "book",
            highlightId: "h" + i,
            createdAt: i,
            body: "x".repeat(400),
            isDeleted: false,
          }),
          hlc: { wallTimeMs: 1000, counter: i },
          deviceId: "other",
          serverSeq: i + 1,
          schemaVersion: 1,
          isDeleted: false,
        };
      });
      const pending = localStorage.getItem("sync-pending") === "1";
      if (pending)
        await db._sync_outbox.put({
          ...records[0],
          hlc: { wallTimeMs: 2000, counter: 0 },
        });
      const prepared = storage.prepareRemoteRecords(records);
      const start = performance.now();
      const { applied } = await storage.applyRemoteRecords(prepared, "timing");
      const elapsed = performance.now() - start;
      if (
        applied !== records.length - Number(pending) ||
        (await db.notes.count()) !== applied
      )
        throw new Error("Incomplete timing fixture");
      return elapsed;
    },
    order[round++ % order.length],
  );
}
