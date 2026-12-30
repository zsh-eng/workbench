import type { Change, OpId } from "loro-crdt/web";
import { initialPeer, knownTime, openNote, savedAt } from "./records";
import type { HistoryRow } from "./history";
import type { Entry } from "./types";

export type HistoryInput = Pick<Entry, "kind" | "id" | "text" | "snapshot" | "createdAt">;
export type HistoryResponse =
  | { rows: HistoryRow[]; limited: boolean }
  | { text: string }
  | { error: string };

// Bound both the ancestor walk and the number of previews the UI must lay out.
const maxRows = 512;
const opKey = (id: OpId) => id.peer + ":" + id.counter;
const keyOf = (ids: OpId[]) => "loro:" + ids.map(opKey).sort().join(",");
type Point = {
  key: string;
  ids: OpId[];
  parent?: string;
  at?: number;
  magnitude: number;
};

// Never accumulate concurrent changes into a series of imaginary documents.
// The end of a change, the precise inputs to a subsequent edit, and the
// saved head are the only states we know existed.
function points(changes: Change[], heads: OpId[]) {
  const times = new Map<string, { order: number; seconds: number }>();
  const ordered = changes.reverse().map((c) => {
    const tip = { peer: c.peer, counter: c.counter + c.length - 1 };
    const parents = c.deps.map((d) => times.get(opKey(d)));
    // Loro can silently reuse a parent's timestamp on an untimed save.
    // Only trust a native-only time strictly newer than all known parents.
    const at =
      savedAt(c.message) ??
      (parents.every((p) => p && p.seconds < c.timestamp)
        ? knownTime(c.timestamp * 1000)
        : undefined);
    // Order parallel branches by recorded time where possible. A clock
    // rollback must not put a child ahead of its parent. Neither the sort
    // key nor Loro's Lamport clock is ever displayed as an edit date.
    const order = Math.max(at ?? 0, ...parents.map((p) => p?.order ?? 0));
    times.set(opKey(tip), { order, seconds: c.timestamp });
    return { c, tip, at, order };
  });
  ordered.sort(
    (a, b) => a.order - b.order || a.c.lamport - b.c.lamport || a.c.peer.localeCompare(b.c.peer),
  );

  const result: Point[] = [];
  const merged = new Set<string>();
  function merge(ids: OpId[]) {
    const key = keyOf(ids);
    if (merged.has(key)) return;
    merged.add(key);
    result.push({ key, ids, magnitude: 0 });
  }
  for (const { c, tip, at } of ordered) {
    if (c.deps.length > 1) merge(c.deps);
    result.push({
      ids: [tip],
      key: keyOf([tip]),
      parent: keyOf(c.deps),
      at,
      // A Loro text operation counts inserted and deleted code points,
      // including substitutions that leave the note's length unchanged.
      magnitude: c.length,
    });
  }
  if (heads.length !== 1 || result.at(-1)?.key !== keyOf(heads)) merge(heads);
  return result;
}

// This handle is private to a preview worker. Checkouts change only this
// disposable document. No editing handle, write path or vault is involved.
export async function historyIndex(entry: HistoryInput) {
  if (!entry.snapshot) throw Error("No editing history.");
  const { doc, text, close } = await openNote(entry);
  try {
    if (doc.shallowSinceFrontiers().length) throw Error("Partial note history.");
    const heads = doc.oplogFrontiers();
    if (heads.length > maxRows) throw Error("Too many concurrent versions.");
    const changes: Change[] = [];
    let limited = false;
    doc.travelChangeAncestors(heads, (c) => {
      if (changes.length >= maxRows || c.deps.length > maxRows) {
        limited = true;
        return false;
      }
      changes.push(c);
      return true;
    });
    const candidates = points(changes, heads);
    const current = candidates.at(-1);
    function body(point: Point) {
      if (point === current) return entry.text;
      doc.checkout(point.ids);
      return text.toString();
    }
    const first = candidates[0];
    if (first.parent === keyOf([])) {
      // Non-empty originals have a deterministic insertion peer. On a
      // blank note the first Loro change was already the user's first edit.
      const original =
        !first.at && String(await initialPeer(entry.id, body(first))) === first.ids[0].peer;
      const at = knownTime(entry.createdAt);
      if (original) first.at = at;
      else candidates.unshift({ key: keyOf([]), ids: [], magnitude: 0, at });
    }

    const rows: HistoryRow[] = [];
    const byKey = new Map<string, Point>();
    // A direct Damai edit is recorded only if the body changed. Parallel
    // branches and merges can have identical results. Compare just those
    // boundaries and keep the newer copy, never a cache of all revisions.
    let newer: Point | undefined;
    let remaining = 32 * 1024 * 1024;
    for (const point of candidates.reverse()) {
      if (rows.length >= maxRows) {
        limited = true;
        break;
      }
      if (newer && newer.parent !== point.key) {
        const previous = body(point);
        const next = body(newer);
        remaining -= previous.length + next.length;
        if (remaining < 0) {
          limited = true;
          break;
        }
        if (previous === next) continue;
      }
      byKey.set(point.key, point);
      rows.push({
        source: rows.length ? "loro" : "current",
        key: point.key,
        at: point.at,
        magnitude: point.magnitude,
      });
      newer = point;
    }
    return {
      rows: rows.reverse(),
      limited,
      read(key: string) {
        const point = byKey.get(key);
        if (!point) throw Error("This version is unavailable.");
        return body(point);
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
