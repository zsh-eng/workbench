import { getMany, result } from "@zsh-eng/local-sync/indexed";
import type { StoredOperation } from "../sync/records";
import type { ReviewLogOperation } from "../sync/schema";
import { studyDayKey } from "../study-day";
import type { SpacedDatabase } from "./persistence";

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
export type StatsRow = ReviewDay | { date: typeof marker; zone: string; sourceCount: number };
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

// A tab still running v1 can append a grade or undo after the upgrade.
// Check the count inside the same snapshot as the days. A v2 write advances
// the expected count only for its own inserts, so it cannot mask a v1 insert.
async function current(tx: IDBTransaction, header: StatsRow | undefined, zone: string) {
  return (
    header &&
    "zone" in header &&
    header.zone === zone &&
    header.sourceCount === (await result(tx.objectStore("reviewLogOperations").count()))
  );
}

export function readReviewDays(db: SpacedDatabase, zone: string) {
  return db.run(["reviewStats", "reviewLogOperations"], "readonly", async (tx) => {
    const rows: StatsRow[] = await result(tx.objectStore("reviewStats").getAll());
    if (!(await current(tx, rows[0], zone))) return null;
    return rows.filter((row): row is ReviewDay => "total" in row && row.total > 0);
  });
}

export function rebuildReviewDays(db: SpacedDatabase, zone: string) {
  return db.run(["reviewLogOperations", "reviewStats"], "readwrite", async (tx) => {
    const stats = tx.objectStore("reviewStats");
    if (await current(tx, await result(stats.get(marker)), zone)) return;
    const source = await result(tx.objectStore("reviewLogOperations").getAll());
    const days = summarizeReviews(visible(source));
    stats.clear();
    stats.put({ date: marker, zone, sourceCount: source.length });
    for (const day of days) stats.put(day);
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

export async function updateStats(tx: IDBTransaction, rows: readonly StoredOperation[]) {
  const stats = tx.objectStore("reviewStats");
  const header = await result<StatsRow | undefined>(stats.get(marker));
  if (!header || !("zone" in header)) return;
  // Invalidate large restores instead of probing more than 64 rows.
  if (rows.length > 32 || header.zone !== studyZone()) {
    stats.delete(marker);
    return;
  }
  const before = await getMany<StoredOperation>(
    tx.objectStore("reviewLogOperations"),
    reviewKeys(rows),
  );
  const after = new Map<string, StoredOperation>();
  for (const row of before) if (row) after.set(row.id, row);
  for (const row of rows) after.set(row.id, row);
  const removed = [...visible(before)];
  const added = [...visible([...after.values()])];
  const dates = new Set([...removed, ...added].map((log) => studyDayKey(log.review)));
  const inserted = after.size - before.filter(Boolean).length;
  const changes: StatsRow[] = inserted
    ? [{ ...header, sourceCount: header.sourceCount + inserted }]
    : [];
  if (dates.size) {
    const existing = await getMany<ReviewDay>(stats, [...dates]);
    const days = new Map<string, ReviewDay>();
    for (const day of existing) if (day) days.set(day.date, day);
    for (const log of removed) adjust(days, log, -1);
    for (const log of added) adjust(days, log, 1);
    changes.push(...days.values());
  }
  for (const change of changes) stats.put(change);
}
