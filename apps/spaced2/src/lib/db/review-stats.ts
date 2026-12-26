import { getMany, result, type Database } from "@zsh-eng/local-sync/indexed";
import type { StoredOperation } from "../sync/records";
import type { ReviewLogOperation } from "../sync/schema";
import { studyDayKey } from "../study-day";

const states = () => ({ new: 0, learning: 0, review: 0, relearning: 0 });
const ratings = () => ({ manual: 0, again: 0, hard: 0, good: 0, easy: 0 });
type Review = Pick<ReviewLogOperation["payload"], "review" | "state" | "grade" | "duration">;

function emptyDay(date: string) {
  return {
    date,
    total: 0,
    counts: states(),
    durations: states(),
    ratings: ratings(),
    hours: Array<number>(24).fill(0),
  };
}
export type ReviewDay = ReturnType<typeof emptyDay>;
const marker = "!zone";
type Header = { date: typeof marker; zone: string; sourceCount: number };
type Delta = { before: Review[]; after: Review[] };
type Pending = { date: typeof marker; zone: ""; revision: string; base?: Header; changes: Delta[] };
const stores = ["reviewLogOperations", "reviewStats"];
export const studyZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function adjust(days: Map<string, ReviewDay>, log: Review, delta: 1 | -1) {
  const date = studyDayKey(log.review);
  const day = days.get(date) ?? emptyDay(date);
  const state = log.state.toLowerCase() as keyof ReviewDay["counts"];
  const grade = log.grade.toLowerCase() as keyof ReviewDay["ratings"];
  day.total += delta;
  day.counts[state] += delta;
  day.durations[state] += delta * log.duration;
  day.ratings[grade] += delta;
  day.hours[new Date(log.review).getHours()] += delta;
  days.set(date, day);
}

export function summarizeReviews(logs: Iterable<Review>): ReviewDay[] {
  const days = new Map<string, ReviewDay>();
  for (const log of logs) adjust(days, log, 1);
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// The log and its undo are independent last-write-wins records. Either may arrive first.
function* visible(rows: readonly (StoredOperation | undefined)[]) {
  const deleted = new Set<string>();
  for (const row of rows) {
    if (row?.type === "reviewLogDeleted" && !row.isDeleted && row.payload.deleted)
      deleted.add(row.payload.reviewLogId);
  }
  for (const row of rows) {
    if (row?.type === "reviewLog" && !row.isDeleted && !deleted.has(row.payload.id))
      yield row.payload;
  }
}

async function headers(tx: IDBTransaction) {
  const row = await result<Header | Pending | undefined>(tx.objectStore("reviewStats").get(marker));
  if (row && "revision" in row) return { pending: row, ready: undefined };
  return { ready: row, pending: undefined };
}

function invalidate(): Pending {
  // An older v2 writer deletes !zone on a zone mismatch. An empty zone
  // makes it invalidate even a same-key replacement while work is pending.
  return { date: marker, zone: "", revision: crypto.randomUUID(), changes: [] };
}

// Old tabs can append grades and undos without marking the summary dirty.
async function snapshot(tx: IDBTransaction) {
  const [{ ready, pending }, count] = await Promise.all([
    headers(tx),
    result(tx.objectStore("reviewLogOperations").count()),
  ]);
  return { ready, pending, count };
}

export function readReviewDays(db: Database, zone: string) {
  return db.run(stores, "readonly", async (tx) => {
    const { ready, count } = await snapshot(tx);
    if (ready?.zone !== zone || ready.sourceCount !== count) return null;
    const rows: ReviewDay[] = await result(
      tx.objectStore("reviewStats").getAll(IDBKeyRange.lowerBound("0")),
    );
    return rows.filter((row) => row.total > 0);
  });
}

// One mutation can contain both sides of an undo, or repeated keys. Compare each affected review once before and once after.
function reviewKeys(rows: readonly StoredOperation[]) {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.type !== "reviewLog" && row.type !== "reviewLogDeleted")
      throw new Error("Unexpected review operation");
    const id = row.type === "reviewLog" ? row.payload.id : row.payload.reviewLogId;
    keys.add(JSON.stringify(["reviewLog", id]));
    keys.add(JSON.stringify(["reviewLogDeleted", id]));
  }
  return [...keys];
}

// Persist the small before/after images with the grade, never the aggregation.
// A crashed worker can retry from this record.
export async function queueStats(tx: IDBTransaction, rows: readonly StoredOperation[]) {
  if (!rows.length) return;
  const stats = tx.objectStore("reviewStats");
  const { ready, pending } = await headers(tx);
  const base = ready ?? pending?.base;
  const changes = pending?.changes ?? [];
  const next = invalidate();
  if (base && rows.length <= 32 && changes.length < 32) {
    const before = await getMany<StoredOperation>(
      tx.objectStore("reviewLogOperations"),
      reviewKeys(rows),
    );
    const present = before.filter((row): row is StoredOperation => !!row);
    const after = new Map(present.map((row) => [row.id, row]));
    for (const row of rows) after.set(row.id, row);
    next.base = { ...base, sourceCount: base.sourceCount + after.size - present.length };
    const compact = ({ review, state, grade, duration }: Review) => ({
      review,
      state,
      grade,
      duration,
    });
    changes.push({
      before: Array.from(visible(before), compact),
      after: Array.from(visible([...after.values()]), compact),
    });
    next.changes = changes;
  }
  stats.put(next);
}

async function patch(stats: IDBObjectStore, changes: Delta[]) {
  const altered = new Set<string>();
  for (const { before, after } of changes)
    for (const item of [...before, ...after]) altered.add(studyDayKey(item.review));
  const existing = await getMany<ReviewDay>(stats, [...altered]);
  const days = new Map<string, ReviewDay>();
  for (const d of existing) if (d) days.set(d.date, d);
  for (const { before, after } of changes) {
    for (const log of before) adjust(days, log, -1);
    for (const log of after) adjust(days, log, 1);
  }
  for (const d of days.values()) {
    if (d.total) stats.put(d);
    else stats.delete(d.date);
  }
}

// Bounded read-only transactions let grades and sync proceed during a rebuild.
// Each page and the final publish must still belong to the same source revision.
export async function rebuildReviewDays(db: Database, zone: string): Promise<boolean> {
  const start = await db.run(
    stores,
    "readwrite",
    async (tx) => {
      const state = await snapshot(tx);
      if (
        !state.pending &&
        (state.ready?.zone !== zone || state.ready.sourceCount !== state.count)
      ) {
        state.pending = invalidate();
        tx.objectStore("reviewStats").put(state.pending);
      }
      return state;
    },
    new Set<string>(),
  );
  if (start.ready?.zone === zone && start.ready.sourceCount === start.count) return true;
  const base = start.pending?.base;
  const delta =
    base?.zone === zone && base.sourceCount === start.count ? start.pending?.changes : undefined;
  const revision = start.pending?.revision;
  const days = new Map<string, ReviewDay>();
  if (!delta && start.count) {
    const undone = await db.run(["reviewLogOperations"], "readonly", async (tx) => {
      const rows: StoredOperation[] = await result(
        tx.objectStore("reviewLogOperations").index("type").getAll("reviewLogDeleted"),
      );
      return new Set(
        rows.flatMap((r) =>
          r.type === "reviewLogDeleted" && !r.isDeleted && r.payload.deleted
            ? [r.payload.reviewLogId]
            : [],
        ),
      );
    });
    let last: string | undefined;
    const size = 1024;
    for (;;) {
      const lower: IDBKeyRange | undefined =
        last === undefined ? undefined : IDBKeyRange.lowerBound(last, true);
      const page: StoredOperation[] | null = await db.run(stores, "readonly", async (tx) => {
        const { pending: current } = await headers(tx);
        if (current?.revision !== revision) return null;
        return result(tx.objectStore("reviewLogOperations").getAll(lower, size));
      });
      if (!page) return false;
      for (const row of page)
        if (row.type === "reviewLog" && !row.isDeleted && !undone.has(row.payload.id))
          adjust(days, row.payload, 1);
      if (page.length < size) break;
      last = page[page.length - 1].id;
    }
  }
  const changed = new Set<string>();
  return db.run(
    stores,
    "readwrite",
    async (tx) => {
      const { ready, pending, count } = await snapshot(tx);
      if (ready?.zone === zone && ready.sourceCount === count) return true;
      if (pending?.revision !== revision || count !== start.count || zone !== studyZone())
        return false;
      const stats = tx.objectStore("reviewStats");
      if (delta) {
        await patch(stats, delta);
      } else {
        stats.clear();
        for (const d of days.values()) stats.put(d);
      }
      stats.put({ date: marker, zone, sourceCount: count });
      changed.add("reviewStats");
      return true;
    },
    changed,
  );
}
