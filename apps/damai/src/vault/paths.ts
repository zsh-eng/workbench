import { directory, pathKey } from "./records";
import type { Entry } from "./types";

export class PathConflict extends Error {}

// Multiple replicas can independently create the same path. Retain all
// IDs, even when a local action would refuse a new collision.
export class PathIndex {
  private files = new Map<string, Map<string, Entry>>();
  private folders = new Map<string, number>();

  private count(key: string, delta: number) {
    for (let parent = directory(key); parent; parent = directory(parent)) {
      const count = (this.folders.get(parent) ?? 0) + delta;
      if (count) this.folders.set(parent, count);
      else this.folders.delete(parent);
    }
  }
  add(entry: Entry) {
    const key = pathKey(entry.path);
    let set = this.files.get(key);
    if (!set) this.files.set(key, (set = new Map()));
    if (!set.has(entry.id)) this.count(key, 1);
    set.set(entry.id, entry);
  }
  remove(entry: Entry) {
    const key = pathKey(entry.path);
    const set = this.files.get(key);
    if (set?.delete(entry.id)) this.count(key, -1);
    if (!set?.size) this.files.delete(key);
  }
  get(path: string, except?: string) {
    const set = this.files.get(pathKey(path));
    if (set) for (const row of set.values()) if (row.id !== except) return row;
  }
  conflicts(path: string, moving?: Entry) {
    const key = pathKey(path);
    const except = moving && !moving.deleted ? moving : undefined;
    // The moving file can itself be the last child of the destination.
    const own = except && pathKey(except.path).startsWith(key + "/") ? 1 : 0;
    if ((this.folders.get(key) ?? 0) > own) return true;
    for (let part = key; part; part = directory(part)) if (this.get(part, except?.id)) return true;
    return false;
  }
}
