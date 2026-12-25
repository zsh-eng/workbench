import type {
  DBCore,
  DBCoreTable,
  DBCoreMutateRequest,
  DBCoreMutateResponse,
  Dexie,
} from "dexie";
import type { StoredOperation } from "../sync/records";
import type { ReviewLogOperation } from "../sync/schema";
import { studyDayKey } from "../study-day";
import type { SpacedDatabase } from "./persistence";

const states = () => ({ new: 0, learning: 0, review: 0, relearning: 0 });
const ratings = () => ({ manual: 0, again: 0, hard: 0, good: 0, easy: 0 });
type Review = Pick<
  ReviewLogOperation["payload"],
  "review" | "state" | "grade" | "duration"
>;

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
export type StatsRow =
  | ReviewDay
  | { date: typeof marker; zone: string; sourceCount: number };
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
    if (
      row?.type === "reviewLogDeleted" &&
      !row.isDeleted &&
      row.payload.deleted
    )
      deleted.add(row.payload.reviewLogId);
  }
  for (const row of rows) {
    if (
      row?.type === "reviewLog" &&
      !row.isDeleted &&
      !deleted.has(row.payload.id)
    )
      yield row.payload;
  }
}

// A tab still running v1 can append a grade or undo after the upgrade.
// Check the count inside the same snapshot as the days. A v2 write advances
// the expected count only for its own inserts, so it cannot mask a v1 insert.
async function current(
  db: SpacedDatabase,
  header: StatsRow | undefined,
  zone: string,
) {
  return (
    header &&
    "zone" in header &&
    header.zone === zone &&
    header.sourceCount === (await db.reviewLogOperations.count())
  );
}

export function readReviewDays(db: SpacedDatabase, zone: string) {
  return db.transaction(
    "r",
    db.reviewStats,
    db.reviewLogOperations,
    async () => {
      const rows = await db.reviewStats.toArray();
      if (!(await current(db, rows[0], zone))) return null;
      return rows.filter(
        (row): row is ReviewDay => "total" in row && row.total > 0,
      );
    },
  );
}

export function rebuildReviewDays(db: SpacedDatabase, zone: string) {
  return db.transaction(
    "rw",
    db.reviewLogOperations,
    db.reviewStats,
    async () => {
      if (await current(db, await db.reviewStats.get(marker), zone)) return;
      const source = await db.reviewLogOperations.toArray();
      const days = summarizeReviews(visible(source));
      await db.reviewStats.clear();
      await db.reviewStats.bulkPut([
        { date: marker, zone, sourceCount: source.length },
        ...days,
      ]);
    },
  );
}

function checkWrite(result: DBCoreMutateResponse) {
  if (result.numFailures) throw Object.values(result.failures)[0];
}

// One mutation can contain both sides of an undo, repeated keys, or partial
// bulk failures. Compare each affected review once before and once after.
function reviewKeys(rows: readonly StoredOperation[]) {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.type !== "reviewLog" && row.type !== "reviewLogDeleted")
      throw new Error("Unexpected review operation");
    const id =
      row.type === "reviewLog" ? row.payload.id : row.payload.reviewLogId;
    keys.add(JSON.stringify(["reviewLog", id]));
    keys.add(JSON.stringify(["reviewLogDeleted", id]));
  }
  return [...keys];
}

async function updateStats(
  source: DBCoreTable,
  stats: DBCoreTable,
  req: DBCoreMutateRequest,
) {
  const { trans } = req;
  const header = await stats.get({ trans, key: marker });
  if (!header) return source.mutate(req);
  try {
    // Cap the extra reads per write at 64 source rows. On a bulk restore
    // invalidate once and defer the recount until Stats opens.
    if (
      req.type === "deleteRange" ||
      req.type === "delete" ||
      req.values.length > 32 ||
      header.zone !== studyZone()
    ) {
      checkWrite(await stats.mutate({ type: "delete", trans, keys: [marker] }));
      return await source.mutate(req);
    }
    const before: (StoredOperation | undefined)[] = await source.getMany({
      trans,
      keys: reviewKeys(req.values),
    });
    const result = await source.mutate(req);
    const after = new Map<string, StoredOperation>();
    for (const row of before) if (row) after.set(row.id, row);
    req.values.forEach((row: StoredOperation, i) => {
      if (!result.failures[i]) after.set(row.id, row);
    });
    const removed = [...visible(before)];
    const added = [...visible([...after.values()])];
    const dates = new Set(
      [...removed, ...added].map((log) => studyDayKey(log.review)),
    );
    const inserted = after.size - before.filter(Boolean).length;
    const changes: StatsRow[] = inserted
      ? [{ ...header, sourceCount: header.sourceCount + inserted }]
      : [];
    if (dates.size) {
      const existing: (ReviewDay | undefined)[] = await stats.getMany({
        trans,
        keys: [...dates],
      });
      const days = new Map<string, ReviewDay>();
      for (const day of existing) if (day) days.set(day.date, day);
      for (const log of removed) adjust(days, log, -1);
      for (const log of added) adjust(days, log, 1);
      changes.push(...days.values());
    }
    if (changes.length)
      checkWrite(await stats.mutate({ type: "put", trans, values: changes }));
    return result;
  } catch (error) {
    trans.abort();
    throw error;
  }
}

// Both local edits and raw sync writes pass here. Extend the source transaction so
// readers can never see a new review with an old total, even across tabs.
export function installReviewStats(db: Dexie) {
  db.use({
    stack: "dbcore",
    name: "ReviewStats",
    create(core: DBCore): DBCore {
      return {
        ...core,
        transaction(stores, mode, options) {
          if (
            mode === "readwrite" &&
            stores.includes("reviewLogOperations") &&
            !stores.includes("reviewStats")
          )
            stores = [...stores, "reviewStats"];
          return core.transaction(stores, mode, options);
        },
        table(name): DBCoreTable {
          const source = core.table(name);
          if (name !== "reviewLogOperations") return source;
          return {
            ...source,
            mutate(req) {
              // Dexie also builds this stack for v1, before the v2 store exists.
              return updateStats(source, core.table("reviewStats"), req);
            },
          };
        },
      };
    },
  });
}
