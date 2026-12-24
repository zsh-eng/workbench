import type { SyncRecord } from "@zsh-eng/local-sync";
import { DexieSyncStorage } from "@zsh-eng/local-sync/dexie";
import {
  bind,
  connect,
  verifyCopy,
  type Profile,
} from "@zsh-eng/local-sync/opfs";
import { EPUBReaderSyncV2DB } from "@/lib/sync-v2/db";
import { readerReplica } from "@/lib/sync-v2/replica";
import {
  READER_SYNC_TABLES,
  SYNC_V2_SYNCED_TABLES,
} from "@/lib/sync-v2/tables";

function open() {
  return connect(
    new Worker(
      new URL("../../../src/lib/sync-v2/replica.worker.ts", import.meta.url),
      {
        type: "module",
      },
    ),
  );
}

/** Only in a disposable test context. Both stores project the same wire
 * values independently. No authentication, file transfer or API calls. */
export async function rehearse(
  records: SyncRecord[],
  profile: Profile,
  stage: (name: string) => void,
) {
  const raw = new EPUBReaderSyncV2DB(crypto.randomUUID());
  const indexed = new DexieSyncStorage({ db: raw, tables: READER_SYNC_TABLES });
  let worker = open();
  try {
    stage("activate");
    const lease = await worker.db({ op: "activate", profile, expected: 0 });
    const stream = { ...lease, namespace: "reader", epoch: "test" };
    const source = {
      scope: {
        origin: profile.origin,
        userId: profile.owner.id,
        namespace: stream.namespace,
        epoch: stream.epoch,
      },
      count: records.length,
      *pages() {
        for (let i = 0; i < records.length; i += 100)
          yield records.slice(i, i + 100);
      },
    };
    stage("Dexie import");
    for (const page of source.pages()) {
      await indexed.applyRemoteRecords(
        indexed.prepareRemoteRecords(page),
        "test",
      );
    }
    stage("copy");
    const report = await verifyCopy(worker.db, stream, source, () => {
      stage("reopen");
      worker.close();
      worker = open();
      return worker.db;
    });
    stage("projection");
    const replica = readerReplica(worker.db, stream);
    let projected = 0;
    for (const name of SYNC_V2_SYNCED_TABLES) {
      const expected = new Map(
        (await raw.table(name).toArray()).map((row) => [
          row.id,
          JSON.stringify(row),
        ]),
      );
      let after: string | undefined;
      do {
        const { items, next } = await replica.table(name).page(after, 73);
        for (const { row } of items) {
          if (expected.get(row.id) !== JSON.stringify(row))
            throw Error("Projection mismatch in " + name);
          expected.delete(row.id);
          projected++;
        }
        after = next;
      } while (after !== undefined);
      if (expected.size) throw Error("Missing projected records");
    }
    // A typed delete must be consumable by an existing Reader client.
    stage("delete");
    const books = replica.table("books");
    const live = await raw.books.filter((row) => !row.isDeleted).first();
    const book = live && (await books.get(live.id));
    if (!book) throw Error("Need a live book for the round trip");
    await replica.commit([
      books.edit({ ...book.row, isDeleted: true }, book.version),
    ]);
    const [change] = await bind(worker.db, stream)({ op: "pending" });
    const prepared = indexed.prepareRemoteRecords([
      {
        ...change!,
        deviceId: "test",
        serverSeq: records.at(-1)!.serverSeq + 1,
      },
    ]);
    await indexed.applyRemoteRecords(prepared, "test");
    const deleted = await raw.books.get(book.row.id);
    if (!deleted?.isDeleted || (await raw._sync_outbox.count()))
      throw Error("Deletion round trip failed");
    return { projected, ...report };
  } finally {
    worker.close();
    await raw.delete();
  }
}
