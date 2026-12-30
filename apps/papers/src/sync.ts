import {
  browserSyncWakeups,
  createNamespacedHttpClient,
  createSyncClientStateStore,
  createSyncController,
  getOrCreateSyncClientState,
  openBrowserSyncProfile,
  RecordSyncStorage,
  SyncClient,
  syncTablePrefix,
  SyncHttpError,
  type SyncController,
  type SyncIdentity,
} from "@zsh-eng/local-sync";
import { downloadFiles, FileBatchHttpError, MAX_BATCH_BYTES } from "@workbench/file-batch";
import { createIndexedScopeGuard } from "@zsh-eng/local-sync/indexed";
import { availableFiles, catalog as storedCatalog, Library, saveBlob, message } from "./library";
import { references, syncTables, type FileRef } from "./model";
import { verifyBlob } from "./files";

const namespace = "papers";
const configured = import.meta.env.VITE_SHARED_API_URL;
const origin = configured ? new URL(configured).origin : location.origin;
const loginKey = "papers:signing-in:" + origin;
export interface Session {
  library: Library;
  sync?: SyncController;
  userId: string | null;
  login?: () => void;
  logout?: () => Promise<void>;
  notice?: string;
}
async function me(): Promise<SyncIdentity> {
  const res = await fetch(origin + "/api/me", {
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error("Sign-in could not be confirmed. Your local library is still here.");
  const data = await res.json();
  if (typeof data.userId !== "string" || !data.userId || data.user?.id !== data.userId)
    throw Error("Invalid sign-in response.");
  return { userId: data.userId, email: data.user.email, name: data.user.name };
}
async function withLock(name: string, signal: AbortSignal, run: () => Promise<void>) {
  if (!navigator.locks) return run();
  await navigator.locks.request(name, { signal }, run);
}
type Http = ReturnType<typeof createNamespacedHttpClient>;
async function transfer(
  library: Library,
  http: Http,
  file: FileRef,
  upload: boolean,
  signal: AbortSignal,
) {
  const path = "/files/" + file.id;
  const init = { signal, timeoutMs: 180000 };
  if (upload) {
    const blob = await library.file(file);
    await verifyBlob(file, blob);
    await http.request(
      path,
      {
        ...init,
        method: "PUT",
        body: blob,
        headers: { "Content-Type": "application/octet-stream" },
      },
      false,
    );
    signal.throwIfAborted();
    await library.raw.table("available").put({ id: file.id, uploaded: true });
  } else {
    const response = await http.request(path, init, false);
    const blob = (await response.blob()).slice(0, file.size + 1, file.type);
    await verifyBlob(file, blob);
    signal.throwIfAborted();
    await library.raw.transaction("rw", [{ name: "available" }, { name: "bytes" }], (db) =>
      saveBlob(db, blob, file.id, true),
    );
  }
}

// Keep record sync responsive during a large restore. A peer can see the
// manifest before the origin has finished uploading. Try the other files too.
async function files(library: Library, http: Http, signal: AbortSignal, deferred: Set<string>) {
  const catalog = await storedCatalog(library.raw);
  const local = await availableFiles(library.raw);
  const all = references(catalog);
  const todo = [...all.values()].filter((f) => !local.get(f.id)?.uploaded);
  // Keep cycling past missing files, including when an entire batch is missing.
  for (const id of deferred) if (!all.has(id) || local.get(id)?.uploaded) deferred.delete(id);
  const order = new Map([...deferred].map((id, i) => [id, i + 1]));
  todo.sort(
    (a, b) =>
      (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) ||
      Number(local.has(b.id)) - Number(local.has(a.id)),
  );
  // A large paper should not hold the record queue behind many more PDFs.
  let limit = 0,
    bytes = 0;
  while (
    limit < Math.min(48, todo.length) &&
    (limit === 0 || bytes + todo[limit].size <= 24 * 1024 * 1024)
  )
    bytes += todo[limit++].size;
  let failure: unknown;
  let received = 0;
  const small = todo.slice(0, limit).filter((f) => f.size <= MAX_BATCH_BYTES && !local.has(f.id));
  const single = todo.slice(0, limit).filter((f) => f.size > MAX_BATCH_BYTES || local.has(f.id));
  let index = 0;
  function postpone(id: string) {
    deferred.delete(id);
    deferred.add(id);
  }
  const controller = new AbortController();
  const combined = AbortSignal.any([controller.signal, signal]);
  async function batch() {
    if (!small.length) return;
    const answer = (e: unknown) =>
      e instanceof SyncHttpError && e.response ? e.response : Promise.reject(e);
    await downloadFiles({
      ids: small.map((f) => f.id),
      signal: combined,
      parallel: 2,
      fetchBatch: (ids, sig) =>
        http
          .request(
            "/files/batch",
            {
              signal: sig,
              method: "POST",
              body: JSON.stringify({ ids }),
              headers: { "Content-Type": "application/json" },
            },
            false,
          )
          .catch(answer),
      fetchOne: (id, sig) => http.request("/files/" + id, { signal: sig }, false).catch(answer),
      async store(id, bytes) {
        const file = all.get(id)!;
        const blob = new Blob([new Uint8Array(bytes)], { type: file.type });
        await verifyBlob(file, blob);
        combined.throwIfAborted();
        await library.raw.transaction("rw", [{ name: "available" }, { name: "bytes" }], (db) =>
          saveBlob(db, blob, id, true),
        );
        received++;
        deferred.delete(id);
      },
      onFailed(id, err) {
        postpone(id);
        if (!(err instanceof FileBatchHttpError && err.status === 404))
          failure ??= err ?? Error("The file download failed.");
      },
    });
  }
  async function worker() {
    while (index < single.length) {
      combined.throwIfAborted();
      const f = single[index++];
      try {
        await transfer(library, http, f, local.has(f.id), combined);
        received++;
        deferred.delete(f.id);
      } catch (error) {
        if (error instanceof SyncHttpError && error.status === 404 && !local.has(f.id)) {
          postpone(f.id);
          continue;
        }
        if (
          combined.aborted ||
          (error instanceof SyncHttpError && [401, 403, 409, 429].includes(error.status)) ||
          (error instanceof Error && error.name === "QuotaExceededError")
        )
          throw error;
        postpone(f.id);
        failure ??= error;
      }
    }
  }
  try {
    await Promise.all([batch(), worker(), worker(), worker()]);
  } finally {
    controller.abort();
  }
  if (failure) throw failure;
  // If a previously unavailable batch just arrived, continue into the
  // remaining postponed IDs. Do not spin when every file still returns 404.
  return (
    todo.length > limit && (received > 0 || todo.slice(limit).some((f) => !deferred.has(f.id)))
  );
}

export async function start(): Promise<Session> {
  if (!configured) {
    const library = new Library("papers:local");
    await library.open();
    return { library, userId: null };
  }
  const stateKey = "papers:state";
  const statusKey = "papers:status";
  const profile = openBrowserSyncProfile({
    origin,
    namespace,
    legacyStateKey: stateKey + ":shared:" + origin,
    legacyStatusKey: statusKey + ":shared:" + origin,
  });
  const { userId, suffix } = profile;
  const returning = Number(sessionStorage.getItem(loginKey));
  sessionStorage.removeItem(loginKey);
  let current: SyncIdentity | undefined;
  let notice: string | undefined;
  if (returning && Date.now() - returning < 10 * 60000) {
    try {
      current = await me();
      if (!profile.select(current.userId)) profile.signal.throwIfAborted();
    } catch (error) {
      profile.signal.throwIfAborted();
      notice = message(error);
    }
  }
  const stateStore = createSyncClientStateStore(localStorage, stateKey + suffix);
  if (userId)
    await withLock("papers:sync" + suffix, profile.signal, async () => {
      getOrCreateSyncClientState(crypto.randomUUID(), stateStore);
    });
  const library = new Library(
    userId ? "papers" + suffix : "papers:local",
    userId ? stateStore : undefined,
  );
  await library.open();
  const login = () => {
    sessionStorage.setItem(loginKey, String(Date.now()));
    location.assign(origin + "/login?returnTo=" + encodeURIComponent(location.origin));
  };
  if (!userId) return { library, userId, login, notice };
  const storage = new RecordSyncStorage({ db: library.raw, tables: syncTables });
  const guardScope = createIndexedScopeGuard(library.raw);
  const deferred = new Set<string>();
  let misses = 0;
  const sync: SyncController = createSyncController({
    user: { userId },
    persist: { storage: localStorage, key: statusKey + suffix },
    wakeups: browserSyncWakeups(origin, namespace, stateStore.read),
    async run({ signal, markRestoring, pass }) {
      await withLock("papers:sync" + suffix, signal, async () => {
        const http = createNamespacedHttpClient({
          origin,
          namespace,
          expectedUserId: profile.requireUserId(),
          guardScope,
          stateStore,
          signal,
        });
        if (!stateStore.read()?.bootstrapped) markRestoring();
        await new SyncClient({
          storage,
          remote: http.remote,
          stateStore,
          signal,
          priority: ["papers", "folders", "links", "editions"].map(syncTablePrefix),
        }).sync({ observer: pass });
        library.finishRestore();
        if (await files(library, http, signal, deferred)) {
          misses = 0;
          sync.requestSync(100);
        } else if (!deferred.size) misses = 0;
        // The notifier announces record pushes. File PUTs may finish after
        // that wakeup. Try again after 1, 2, 4 and 8 seconds before falling
        // back to the controller's periodic sync for long-lived absences.
        else if (misses < 4) sync.requestSync(1000 * 2 ** misses++);
      });
    },
  });
  if (current) sync.confirmSignedIn(current);
  library.onWrite = () => sync.requestSync(400);
  function pending() {
    const data = library.snapshot();
    const transfers = data.fileRefs.filter((file) => !data.available.get(file.id)?.uploaded);
    sync.setPending(data.pending + transfers.length);
  }
  const unsubscribe = library.subscribe(pending);
  pending();
  profile.signal.addEventListener(
    "abort",
    () => {
      unsubscribe();
      sync.dispose();
      library.close();
    },
    { once: true },
  );
  sync.start();
  async function logout() {
    sync.stop();
    try {
      const result = await fetch(origin + "/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        credentials: "include",
        signal: AbortSignal.timeout(10000),
      });
      if (!result.ok && result.status !== 401)
        throw Error("Could not sign out. Try again when online.");
      sync.signOut();
      profile.select(null);
    } catch (error) {
      sync.start();
      throw error;
    }
  }
  return { library, userId, login, logout, sync, notice };
}
