/** Controlled handoff on an isolated local origin. No automatic account
 * changes. Keep the original library, including all its files, in place. */
import type { SyncScope } from "@zsh-eng/local-sync";
import { ReplicaError } from "@zsh-eng/local-sync/opfs";
import type { BookRating } from "@/data/books";
import { readSyncClientState } from "./client-state";
import { syncV2SyncDb as legacy } from "./db";
import { withPilotLock, type PilotOwner } from "./pilot-gate";
import { openReaderReplica } from "./replica";
import { assertIdleReader, auditReaderReplica } from "./replica-audit";
import { SyncV2Client } from "./sync";

function original(owner?: PilotOwner) {
  const state = readSyncClientState();
  if (!state?.bootstrapped || !state.scope)
    throw Error("Restore Reader before migration");
  if (
    owner &&
    (state.deviceId !== owner.original || !sameScope(state.scope, owner.scope))
  )
    throw Error("Original Reader identity changed");
  return { deviceId: state.deviceId, scope: state.scope };
}

function sameScope(a: SyncScope, b: SyncScope) {
  return (
    a.origin === b.origin &&
    a.userId === b.userId &&
    a.namespace === b.namespace &&
    a.epoch === b.epoch
  );
}

async function openCandidate(scope: SyncScope) {
  try {
    return await openReaderReplica({ scope });
  } catch (error) {
    // Only allow the first activation. A different active account, even
    // one selected between these calls, fails the generation check.
    if (!(error instanceof ReplicaError) || error.code !== "profile_changed")
      throw error;
    return openReaderReplica({ scope, activate: 0 });
  }
}

export function beginPilot() {
  return withPilotLock(async (owners) => {
    if (await owners.get("owner")) throw Error("Migration already active");
    const { scope, deviceId } = original();
    await assertIdleReader();
    // Discard the full import heap before the audit and before exposing
    // an editor. Verify on a fresh worker against the published files.
    const candidate = await openCandidate(scope);
    try {
      if ((await candidate.stats()).pending)
        throw Error("Replica has unsent edits");
      await candidate.sync({ pullOnly: true });
      await candidate.compact();
    } finally {
      candidate.close();
    }
    const library = await openReaderReplica({ scope });
    try {
      const { checked } = await auditReaderReplica(library);
      const owner: PilotOwner = {
        id: "owner",
        lease: crypto.randomUUID(),
        scope,
        original: deviceId,
        replica: (await library.stats()).deviceId,
        generation: library.generation,
        phase: "active",
      };
      original(owner);
      // The sole publication point. Before this durable write a crash
      // leaves the old client in charge. Afterwards it cannot bootstrap.
      await owners.add(owner);
      return { lease: owner.lease, checked };
    } finally {
      library.close();
    }
  });
}

export function pilotStatus() {
  return withPilotLock(async (owners) => {
    const owner = await owners.get("owner");
    if (!owner) return null;
    original(owner);
    return { phase: owner.phase, lease: owner.lease };
  });
}

function checkOwner(owner: PilotOwner | undefined, lease: string) {
  if (!owner || owner.lease !== lease) throw Error("Stale migration session");
  original(owner);
  return owner;
}

// Load the worker once so local reads and writes keep working without
// network access. The worker does not grant authority to write. Each
// operation must also obtain the lock and check the persistent owner.
export async function openPilot(lease: string) {
  const library = await withPilotLock(async (owners) => {
    const owner = checkOwner(await owners.get("owner"), lease);
    return openReaderReplica({ scope: owner.scope });
  });
  const books = library.table("books");
  const close = library.close;
  function run<T>(action: "read" | "edit" | "return", fn: () => Promise<T>) {
    return withPilotLock(async (owners) => {
      const owner = checkOwner(await owners.get("owner"), lease);
      if (
        owner.phase !== "active" &&
        !(action !== "edit" && owner.phase === "returning")
      )
        throw Error("Return to IndexedDB already started");
      const state = await library.stats();
      if (
        !state.bootstrapped ||
        state.deviceId !== owner.replica ||
        library.generation !== owner.generation
      )
        throw Error("Reader replica changed");
      if (action === "return" && owner.phase === "active") {
        // An interrupted return can resume, but cannot accept new edits
        // while the original store catches up.
        await owners.put({ ...owner, phase: "returning" });
      }
      const result = await fn();
      original(owner);
      if (action === "return") {
        await owners.delete(owner.id);
        close();
      }
      return result;
    });
  }
  async function get(id: string) {
    const found = await books.get(id);
    if (!found || found.row.isDeleted) throw Error("Book no longer available");
    return found;
  }
  return {
    close,
    book: (id: string) =>
      run("read", async () => {
        const { row, version } = await get(id);
        return {
          rating: row.rating ?? null,
          version,
          pending: (await library.stats()).pending,
        };
      }),
    rate: (id: string, version: string, rating: BookRating | null) =>
      run("edit", async () => {
        if (
          rating !== null &&
          (!Number.isInteger(rating) || rating < 1 || rating > 5)
        )
          throw Error("Invalid rating");
        const { row } = await get(id);
        if (rating === null) delete row.rating;
        else row.rating = rating;
        await library.commit([books.edit(row, version)]);
      }),
    returnToIndexedDB: () =>
      run("return", async () => {
        await assertIdleReader();
        const { pushed } = await library.sync();
        // Sync pulls before it pushes. Only another unfiltered pull can
        // advance our cursor over the server sequence of our own edit.
        if (pushed) await library.sync({ pullOnly: true });
        if ((await library.stats()).pending)
          throw Error("Replica still has pending edits");
        await new SyncV2Client({ syncDb: legacy }).pull();
        return auditReaderReplica(library);
      }),
  };
}
