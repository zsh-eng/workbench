/**
 * The databases of Design frames: one for each frame, named
 * `design-frame-<uuid>`, held by a Web Lock while the frame lives. Only the
 * frame's runtime may open a database with this prefix
 * (features/sync-lab/runtime.ts).
 */
export const DATABASE_PREFIX = "design-frame-";
const LOCK_PREFIX = "reader-design-frame:";

/** Holds the database's name for the frame's life. */
export function holdDatabase(name: string): Promise<void> {
  const locks = navigator.locks;
  if (!locks) return Promise.resolve();
  return new Promise((granted) => {
    void locks.request(LOCK_PREFIX + name, () => {
      granted();
      return new Promise<never>(() => {});
    });
  });
}

/**
 * Deletes the databases of frames that have gone: a frame deletes its own
 * when it goes, but a closed tab or a crash can leave one. The Screens page
 * runs this when it opens, and each frame when it starts.
 */
export async function sweepDatabases(own = ""): Promise<void> {
  const locks = navigator.locks;
  if (!locks || !("databases" in indexedDB)) return;
  // A frame makes its database only once it holds its lock, so the locks
  // read after the list include the lock of each database in it.
  const databases = await indexedDB.databases();
  const held = await locks.query();
  const live = new Set(
    [...(held.held ?? []), ...(held.pending ?? [])].map((lock) => lock.name),
  );
  for (const { name } of databases) {
    if (!name?.startsWith(DATABASE_PREFIX) || name === own) continue;
    if (live.has(LOCK_PREFIX + name)) continue;
    indexedDB.deleteDatabase(name);
  }
}
