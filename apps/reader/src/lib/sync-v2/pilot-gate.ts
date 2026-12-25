// Only for a fresh, local shared stack. A build predating this protocol
// cannot participate in its lifetime lock.
import Dexie, { type Table } from "dexie";
import type { SyncScope } from "@zsh-eng/local-sync";
import { SHARED_API_ORIGIN } from "../shared-api";

export function localPilotEnabled() {
  return (
    import.meta.env.DEV &&
    location.hostname === "localhost" &&
    !!SHARED_API_ORIGIN &&
    new URL(SHARED_API_ORIGIN).hostname === "localhost"
  );
}

export interface PilotOwner {
  id: "owner";
  lease: string;
  scope: SyncScope;
  original: string;
  replica: string;
  generation: number;
  phase: "active" | "returning";
}

const lock = "reader-storage:" + SHARED_API_ORIGIN;

async function ledger<T>(
  run: (owners: Table<PilotOwner, string>) => Promise<T>,
) {
  const db = new Dexie(lock, { chromeTransactionDurability: "strict" });
  db.version(1).stores({ owners: "id" });
  try {
    return await run(db.table("owners"));
  } finally {
    db.close();
  }
}

// Retain the shared lock until the document dies. Visibility changes and
// pagehide are insufficient because a suspended document can resume.
export function enterLocalReader() {
  if (!localPilotEnabled()) return;
  return new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request(lock, { mode: "shared" }, async () => {
        if (await ledger((owners) => owners.get("owner")))
          throw Error(
            "Reader migration in progress. Finish the local pilot before opening this library.",
          );
        resolve();
        await new Promise<never>(() => {});
      })
      .catch(reject);
  });
}

export function withPilotLock<T>(
  run: (owners: Table<PilotOwner, string>) => Promise<T>,
) {
  if (!localPilotEnabled())
    throw Error("Reader pilot requires a local shared stack");
  return navigator.locks.request(lock, { ifAvailable: true }, async (held) => {
    if (!held) throw Error("Close other Reader tabs before migration");
    return ledger(run);
  });
}
