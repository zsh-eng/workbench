import { createSyncClientStateStore } from "./client-state.js";
import { SyncScopeError } from "./errors.js";

interface Selection {
  userId: string | null;
  generation: string;
}

/**
 * Select storage before opening any databases. A document keeps one immutable
 * profile. Changing it retires the document, including its in-memory caches.
 * The selection is a routing hint, never proof of a server session.
 */
export function openBrowserSyncProfile(options: {
  origin: string;
  namespace: string;
  /** Keys before the app added per-account storage, including the origin suffix. */
  legacyStateKey: string;
  legacyStatusKey: string;
  browser?: Window;
}) {
  const browser = options.browser ?? window;
  const storage = browser.localStorage;
  const origin = new URL(options.origin).origin;
  const key = `sync-profile:${options.namespace}:${origin}`;
  const base = `:shared:${origin}`;
  // Only a previously bound stream can prove who owns a legacy database.
  // Keep this mapping even when the cursor is reset or the user signs out.
  const legacyKey = key + ":legacy";
  let legacy = storage.getItem(legacyKey);
  if (legacy === null) {
    const state = createSyncClientStateStore(
      storage,
      options.legacyStateKey,
    ).read();
    const scope = state?.scope;
    if (
      scope &&
      (scope.origin !== origin || scope.namespace !== options.namespace)
    )
      throw new SyncScopeError("Incorrect legacy library scope");
    const saved = storage.getItem(options.legacyStatusKey);
    let remembered: unknown;
    let expired = false;
    try {
      const status = saved && JSON.parse(saved);
      remembered = status?.user?.userId;
      expired = status?.expired === true;
    } catch {
      remembered = true; // Unreadable ownership evidence. Leave the old store alone.
    }
    const guest =
      state && !state.bootstrapped && !state.pullCursor && !remembered;
    legacy = scope ? "user:" + scope.userId : guest ? "guest" : "none";
    // An expired status remembers ownership, not a current session. The
    // scope still selects the old database after a verified sign-in. Drop
    // only the status cache so it cannot pause that account's first pass.
    if (scope && expired) storage.removeItem(options.legacyStatusKey);
    storage.setItem(legacyKey, legacy);
    if (
      !expired &&
      scope &&
      scope.userId === remembered &&
      storage.getItem(key) === null
    )
      storage.setItem(
        key,
        JSON.stringify({
          userId: scope.userId,
          generation: crypto.randomUUID(),
        }),
      );
  }
  const encoded = storage.getItem(key);
  const userId: unknown = encoded === null ? null : JSON.parse(encoded).userId;
  if (userId !== null && (typeof userId !== "string" || !userId))
    throw new SyncScopeError("Invalid local profile");
  const owner = userId === null ? "guest" : "user:" + userId;
  const suffix = owner === legacy ? base : base + ":" + owner;
  const lifetime = new AbortController();
  function retire() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    browser.document.documentElement.hidden = true;
    // Drop routes that refer to the previous owner's records.
    if (userId !== null) browser.location.replace("/");
    else browser.location.reload();
  }
  function check() {
    if (storage.getItem(key) !== encoded) retire();
  }
  browser.addEventListener(
    "storage",
    (event) => {
      if (event.key === key || event.key === null) check();
    },
    { signal: lifetime.signal },
  );
  browser.addEventListener("pageshow", check, { signal: lifetime.signal });
  return {
    userId,
    suffix,
    usesLegacyStorage: owner === legacy,
    signal: lifetime.signal,
    /** Call only after an authenticated server answer or explicit sign-out. */
    select(next: string | null) {
      check();
      if (lifetime.signal.aborted) return false;
      if (next === userId) return true;
      if (next === "") throw new SyncScopeError("Missing account identity");
      const selection: Selection = {
        userId: next,
        generation: crypto.randomUUID(),
      };
      try {
        storage.setItem(key, JSON.stringify(selection));
      } catch (error) {
        // A full store must not strand a signed-out account on screen.
        storage.removeItem(key);
        if (userId === null) throw error;
      }
      retire();
      return false;
    },
    requireUserId() {
      check();
      lifetime.signal.throwIfAborted();
      if (userId === null)
        throw new SyncScopeError("Guest data stays on this device");
      return userId;
    },
  };
}
