import { syncScopeSchema, type SyncScope } from "../protocol.js";
import type { SyncTableMap } from "../tables.js";
import {
  compact,
  connect,
  type Invalidation,
  type PassOptions,
} from "./client.js";
import { bindTables, type DomainRow } from "./tables.js";

export interface OpenReplicaOptions {
  app: string;
  /** Supply a scope obtained for the authenticated principal. */
  scope: SyncScope;
  createWorker: () => Worker;
  /** Omit to join the existing profile. Pass the generation observed
   * before a deliberate account switch. An empty store starts at zero. */
  activate?: number;
  priority?: readonly string[];
  onInvalidate?: (event: Invalidation) => void;
}

/** One lifetime owns a connection and any transfers and maintenance it starts.
 * Other tabs must explicitly reopen after a profile switch. */
export async function openReplica<
  Schema extends { [K in keyof Schema]: DomainRow },
>(
  options: OpenReplicaOptions,
  tables: SyncTableMap & Record<keyof Schema, SyncTableMap[string]>,
) {
  const { app, createWorker, activate, onInvalidate } = options;
  const scope = syncScopeSchema.parse(options.scope);
  const priority = options.priority && [...options.priority];
  const { origin, userId, namespace, epoch } = scope;
  const profile = {
    app,
    origin,
    owner: { kind: "account" as const, id: userId },
  };
  const life = new AbortController();
  const { db, close: stop } = connect(createWorker(), (event) => {
    if (event.app === app && event.origin === origin) onInvalidate?.(event);
  });
  const close = () => {
    life.abort();
    stop();
  };
  try {
    const lease = await db({
      op: "open",
      profile,
      namespace,
      epoch,
      expected: activate,
    });
    const stream = { ...lease, namespace, epoch };
    const { sync, ...store } = bindTables<Schema>(db, stream, tables);
    // Fail the open on unavailable storage or a corrupt active manifest.
    await store.stats();
    const active = (signal?: AbortSignal) =>
      signal ? AbortSignal.any([signal, life.signal]) : life.signal;
    return {
      ...store,
      scope: Object.freeze(scope),
      generation: lease.generation,
      sync: (
        options: Pick<PassOptions, "observer" | "pullOnly"> = {},
        signal?: AbortSignal,
      ) => sync({ ...options, priority }, active(signal)),
      compact: (signal?: AbortSignal) =>
        compact(createWorker, stream, active(signal)),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
