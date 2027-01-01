import { reader } from "@zsh-eng/local-sync/workbench";
/**
 * Reader's record sync on the shared sync controller (`@zsh-eng/local-sync`).
 * The controller decides when to sync, backs off after failures, and holds
 * the connection, account and sync status that the UI shows.
 */
import {
  browserSyncNetwork,
  browserSyncWakeups,
  createSyncController,
  type SyncFailure,
  type SyncNetworkSource,
} from "@zsh-eng/local-sync";
import {
  getLabAccountSource,
  getLabRuntime,
  getRuntimeOnline,
  getRuntimeStorage,
  subscribeRuntimeOnline,
} from "@/features/sync-lab/runtime";
import { refreshHistory } from "@/data/journal";
import { getOrCreateDeviceId } from "@/lib/device";
import { SHARED_API_ORIGIN, SHARED_STORAGE_SUFFIX, syncProfile } from "@/lib/shared-api";
import { getOrCreateSyncClientState, readSyncClientState } from "@/lib/sync-v2/client-state";
import { syncV2SyncDb } from "@/lib/sync-v2/db";
import { syncJournal } from "@/lib/sync-v2/journal";
import { SyncV2Client } from "@/lib/sync-v2/sync";

const SYNC_INTERVAL_MS = 30_000;
/** The remembered account and last sync time, per API origin. */
export const SYNC_STATUS_STORAGE_KEY = "epub-reader-sync-status" + SHARED_STORAGE_SUFFIX;

export type SyncServiceResult =
  | { status: "offline" }
  | { status: "cancelled" }
  | { status: "completed" };

/** A manual sync failed; `failure` says why in the controller's terms. */
export class SyncFailedError extends Error {
  readonly failure: SyncFailure;
  constructor(failure: SyncFailure) {
    super("message" in failure ? failure.message : `Sync failed (${failure.kind})`);
    this.name = "SyncFailedError";
    this.failure = failure;
  }
}

/** The browser's network, or the Sync Lab's simulated one inside the lab. */
function readerNetwork(): SyncNetworkSource {
  const browser = browserSyncNetwork();
  return {
    isOnline: getRuntimeOnline,
    isVisible: browser.isVisible,
    subscribe(listener) {
      const stopOnline = subscribeRuntimeOnline((online) =>
        listener(online ? "online" : "offline"),
      );
      const stopVisible = browser.subscribe((event) => {
        if (event === "visible" || event === "hidden") listener(event);
      });
      return () => {
        stopOnline();
        stopVisible();
      };
    },
  };
}

/**
 * One pass at a time in this browser. Tabs share one device id and one
 * database: a page one tab pulled must not land after another tab has
 * pushed a newer value of the same key, since this device's own pushes are
 * never pulled back to correct it.
 */
function oneTabAtATime(signal: AbortSignal, pass: () => Promise<void>): Promise<void> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return pass();
  return locks.request(`reader-sync:${syncV2SyncDb.name}`, { signal }, pass);
}

/** Owns automatic record sync for one application lifetime. */
class SyncService {
  private refreshingHistory = false;
  private checkHistoryAt = 0;
  readonly controller = createSyncController({
    wakeups: syncProfile?.userId
      ? browserSyncWakeups(SHARED_API_ORIGIN, reader.namespace, readSyncClientState)
      : undefined,
    run: ({ signal, markRestoring, pass }) =>
      oneTabAtATime(signal, async () => {
        // Let a recreated database invalidate the old cursor before any pull.
        if (syncProfile) await syncV2SyncDb.open();
        if (!readSyncClientState()?.bootstrapped) markRestoring();
        await new SyncV2Client({
          syncDb: syncV2SyncDb,
          onEvent: getLabRuntime()?.onSyncEvent,
          signal,
        }).sync({ observer: pass });
        if (
          syncProfile?.userId &&
          !this.refreshingHistory &&
          !signal.aborted &&
          Date.now() >= this.checkHistoryAt
        ) {
          // Checkpoint writes can trigger many sync passes in a single minute.
          this.checkHistoryAt = Date.now() + SYNC_INTERVAL_MS;
          this.refreshingHistory = true;
          void refreshHistory()
            .catch(() => {
              // Keep the verified offline copy. A later pass retries independently.
              if (!syncProfile?.signal.aborted) console.warn("Journal history refresh failed");
            })
            .finally(() => {
              this.refreshingHistory = false;
            });
        }
      }),
    journal: syncJournal,
    network: readerNetwork(),
    intervalMs: SYNC_INTERVAL_MS,
    persist: { storage: getRuntimeStorage(), key: SYNC_STATUS_STORAGE_KEY },
  });
  private requested = false;
  private readonly unsubscribers: Array<() => void> = [];

  constructor() {
    getOrCreateSyncClientState(getOrCreateDeviceId());
    if (typeof window === "undefined") return;
    syncProfile?.signal.addEventListener("abort", () => this.dispose());
    if (syncProfile?.userId) {
      this.unsubscribers.push(
        this.controller.subscribe(() => {
          if (this.getSnapshot().failure?.kind === "unauthorized") syncProfile?.select(null);
        }),
      );
    }
    const lab = getLabRuntime();
    if (!lab) return;
    // Lab clients have a synthetic account (see use-auth): Sync Lab's is
    // always signed in, a Design frame's follows its runtime.
    const account = getLabAccountSource(lab);
    const follow = () => {
      const { status, user } = account.get();
      if (status === "signed-out" || !user) {
        this.controller.signOut();
        return;
      }
      this.controller.confirmSignedIn({
        userId: user.id,
        name: user.name,
        email: user.email,
      });
      if (status === "expired") this.controller.confirmSignedOut();
    };
    follow();
    this.unsubscribers.push(account.subscribe(follow));
    this.unsubscribers.push(lab.subscribeAutoSync(this.update));
  }

  subscribe = (listener: () => void) => this.controller.subscribe(listener);
  getSnapshot = () => this.controller.getSnapshot();

  /** Sync now, then periodically, on reconnect and on return to the app. */
  startPeriodicSync(): void {
    this.requested = true;
    this.update();
  }

  stopPeriodicSync(): void {
    this.requested = false;
    this.controller.stop();
  }

  dispose(): void {
    this.stopPeriodicSync();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.controller.dispose();
  }

  /** A manual sync. Rejects with `SyncFailedError` so the caller can say so. */
  async syncAll(): Promise<SyncServiceResult> {
    this.checkHistoryAt = 0;
    const attempt = await this.controller.syncNow();
    if (attempt.outcome === "failed") {
      console.error("Sync failed:", attempt.failure);
      throw new SyncFailedError(attempt.failure);
    }
    return {
      status: attempt.outcome === "synced" ? "completed" : attempt.outcome,
    };
  }

  /** Call after stopping the scheduler to wait for issued sync exchanges. */
  drain(): Promise<void> {
    return this.controller.drain();
  }

  private update = (): void => {
    if (this.requested && (getLabRuntime()?.autoSync() ?? true)) this.controller.start();
    else this.controller.stop();
  };
}

export const syncService = new SyncService();
export { SyncService };
