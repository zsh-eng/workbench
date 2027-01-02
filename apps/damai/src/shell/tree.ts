import { fold } from "../search/text";
import { displayName } from "../vault/records";
import type { Entry } from "../vault/types";
type Item = { path: string; name: string; depth: number; file?: string };
export type Row = Item & { position: number; siblings: number };
type Folder = { folders: Map<string, Folder>; rows: Item[]; path: string };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function tree(entries: Iterable<Entry>, empty: readonly string[] = []) {
  const root: Folder = { folders: new Map(), rows: [], path: "" };
  function directory(segments: string[], length: number) {
    let node = root;
    for (let i = 0; i < length; i++) {
      const name = segments[i];
      let next = node.folders.get(name);
      if (!next) {
        next = { folders: new Map(), rows: [], path: (node.path ? node.path + "/" : "") + name };
        node.folders.set(name, next);
      }
      node = next;
    }
    return node;
  }
  for (const path of empty) {
    const parts = path.split("/");
    directory(parts, parts.length);
  }
  for (const { deleted, path, id } of entries) {
    if (deleted) continue;
    const segments = path.split("/");
    const node = directory(segments, segments.length - 1);
    node.rows.push({ path, name: displayName(path), depth: segments.length - 1, file: id });
  }
  function sort(node: Folder) {
    node.rows.sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.path, b.path));
    node.folders = new Map([...node.folders.entries()].sort(([a], [b]) => collator.compare(a, b)));
    for (const folder of node.folders.values()) sort(folder);
  }
  sort(root);
  return root;
}
export function flatten(root: Folder, expanded: string[]) {
  const open = new Set(expanded),
    output: Row[] = [];
  function visit(node: Folder, depth: number) {
    // A virtualized tree only mounts a window of siblings. Count direct
    // children here so expanded descendants don't distort the positions.
    const siblings = node.folders.size + node.rows.length;
    let position = 0;
    for (const [name, folder] of node.folders) {
      output.push({ path: folder.path, name, depth, position: ++position, siblings });
      if (open.has(folder.path)) visit(folder, depth + 1);
    }
    for (const row of node.rows) output.push({ ...row, position: ++position, siblings });
  }
  visit(root, 0);
  return output;
}

// Type to move focus through the visible tree. Start after the cursor for
// a new prefix and keep the current match while the prefix grows.
export function matchName(rows: Row[], cursor: number, prefix: string, continuing: boolean) {
  const query = fold(prefix);
  if (!query) return -1;
  const from = Math.max(0, cursor + (continuing ? 0 : 1));
  for (let step = 0; step < rows.length; step++) {
    const i = (from + step) % rows.length;
    if (fold(rows[i].name).startsWith(query)) return i;
  }
  return -1;
}
