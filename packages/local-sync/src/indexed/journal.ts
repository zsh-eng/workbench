import type { IndexedRecords } from "./records.js";
import type { SyncJournalEntry, SyncJournalStore } from "../journal.js";

export class IndexedSyncJournalStore implements SyncJournalStore {
  constructor(private db: IndexedRecords) {}
  private table(db = this.db) {
    return db.table<SyncJournalEntry>("_sync_journal");
  }
  load() {
    return this.table().toArray();
  }
  async put(entry: SyncJournalEntry) {
    await this.table().put(entry);
  }
  compact(decide: Parameters<SyncJournalStore["compact"]>[0]) {
    return this.db.transaction("rw", this.table(), async (db) => {
      const table = this.table(db);
      const { put, remove } = decide(await table.toArray());
      await table.bulkDelete(remove);
      await table.bulkPut(put);
      return table.toArray();
    });
  }
}
