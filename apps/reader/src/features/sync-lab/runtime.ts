import type { FileRemoteApi } from "@/lib/files/file-remote-api";
import type { SyncV2Remote, SyncV2Event } from "@/lib/sync-v2/sync";

/** A runtime's account: who the app thinks is signed in. */
export interface LabAccount {
  status: "signed-in" | "signed-out" | "expired";
  user?: { id: string; name: string; email: string };
}

/** Sync Lab's synthetic account, always signed in. */
export const SYNC_LAB_ACCOUNT: LabAccount = {
  status: "signed-in",
  user: { id: "sync-lab-user", name: "Sync Lab", email: "lab@example.invalid" },
};

/** Installed by the frame bootstrap before any application singleton is loaded. */
export interface LabRuntimeConfig {
  databaseName: string;
  deviceId: string;
  storage: Storage;
  syncRemote: SyncV2Remote;
  fileRemote: FileRemoteApi;
  isOnline(): boolean;
  subscribeOnline(listener: () => void): () => void;
  autoSync(): boolean;
  subscribeAutoSync(listener: () => void): () => void;
  now(): number;
  onSyncEvent?: (event: SyncV2Event) => void;
  /**
   * The account, when it is not Sync Lab's. The Design page's frames sign
   * in and out with it; it returns the same object until it changes.
   */
  account?: () => LabAccount;
  subscribeAccount?: (listener: () => void) => () => void;
}

declare global {
  interface Window {
    __SYNC_LAB_RUNTIME__?: LabRuntimeConfig;
  }
}

/**
 * The isolated databases a runtime may use: Sync Lab's clients, and the
 * Design page's frames, which run the app on sample data.
 */
const RUNTIME_DATABASE_PREFIXES = ["sync-lab-", "design-frame-"];

export function configureLabRuntime(config: LabRuntimeConfig): void {
  if (
    !RUNTIME_DATABASE_PREFIXES.some((prefix) =>
      config.databaseName.startsWith(prefix),
    )
  ) {
    throw new Error(
      "Lab databases must use the sync-lab- or design-frame- prefix",
    );
  }
  if (window.__SYNC_LAB_RUNTIME__) {
    throw new Error("A lab frame runtime cannot be replaced");
  }
  window.__SYNC_LAB_RUNTIME__ = config;
}

export function getLabRuntime(): LabRuntimeConfig | undefined {
  return typeof window === "undefined"
    ? undefined
    : window.__SYNC_LAB_RUNTIME__;
}

const SYNC_LAB_ACCOUNT_SOURCE = () => SYNC_LAB_ACCOUNT;
const NO_ACCOUNT_CHANGES = () => () => {};

/** The runtime's account and its changes; Sync Lab's when it sets none. */
export function getLabAccountSource(lab: LabRuntimeConfig): {
  get: () => LabAccount;
  subscribe: (listener: () => void) => () => void;
} {
  return {
    get: lab.account ?? SYNC_LAB_ACCOUNT_SOURCE,
    subscribe: lab.subscribeAccount ?? NO_ACCOUNT_CHANGES,
  };
}

export function getRuntimeStorage(): Storage {
  return getLabRuntime()?.storage ?? localStorage;
}

export function getRuntimeOnline(): boolean {
  return (
    getLabRuntime()?.isOnline() ??
    (typeof navigator === "undefined" || navigator.onLine)
  );
}

export function subscribeRuntimeOnline(
  listener: (online: boolean) => void,
): () => void {
  const lab = getLabRuntime();
  if (lab) return lab.subscribeOnline(() => listener(lab.isOnline()));
  const online = () => listener(true);
  const offline = () => listener(false);
  window.addEventListener("online", online);
  window.addEventListener("offline", offline);
  return () => {
    window.removeEventListener("online", online);
    window.removeEventListener("offline", offline);
  };
}

const pendingDrains = new Set<() => Promise<void>>();

/** Keep cleanup writes reachable until their owner has finished persisting. */
export function registerLabDrain(drain: () => Promise<void>): () => void {
  if (!getLabRuntime()) return () => {};
  pendingDrains.add(drain);
  return () => {
    void drain().then(
      () => pendingDrains.delete(drain),
      () => pendingDrains.delete(drain),
    );
  };
}

/** Called after React unmount has queued final checkpoint and session writes. */
export async function drainLabWork(): Promise<void> {
  await Promise.all([...pendingDrains].map((drain) => drain()));
}
