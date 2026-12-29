import { completedReads, type Book, type Source } from "../journal/snapshot";
import type { ReadingSessionsData } from "@/hooks/use-reading-sessions-query";
import type { journalRecords } from "@/data/journal";
import type { HistoricalTime } from "@/lib/reading-session-stats";

export type JournalStatsProps = {
  records: Awaited<ReturnType<typeof journalRecords>>;
  works: Book[];
  source?: Source;
  filtered: boolean;
};

// Totals can describe a whole book. Only place them in a month or year
// shared by all its observed dates. An empty period means all-time only.
function periodFor(days: string[]) {
  if (!days.length) return "";
  const first = days[0];
  for (const digits of [7, 4]) {
    const key = first.slice(0, digits);
    if (days.every((day) => day.startsWith(key))) return key;
  }
  return "";
}

export function journalStatsInput({ works, records, source, filtered }: JournalStatsProps) {
  const byId = new Map(works.map((book) => [book.readerId ?? book.id, book]));
  const includes = (name: Source) => !source || source === name;
  const visible = (row: { bookId: string }) => !filtered || byId.has(row.bookId);
  // Keep both timelines intact. Count the linked Goodreads works once
  // when combining sources, even if the Reader status was set a day later.
  const linked = new Set(source ? [] : works.flatMap((b) => b.readerFinishIds ?? []));
  const native: ReadingSessionsData = {
    books: records.books,
    sessions: includes("Reader") ? records.sessions.filter(visible) : [],
    finishes: includes("Reader")
      ? records.states.filter((s) => s.status === "finished" && visible(s) && !linked.has(s.id))
      : [],
  };
  const times: HistoricalTime[] = [];
  const monthFinishes: { bookId: string; month: string; reconstructed?: boolean }[] = [];
  const days = new Set<string>();
  const rereads: { bookId: string; dates: string[]; undated: number }[] = [];
  const undatedFinishes = new Set<string>();
  const recalledFinishes = new Set<string>();

  for (const [bookId, b] of byId) {
    const reads = completedReads(b, source);
    if (reads.year) monthFinishes.push({ bookId, month: reads.year, reconstructed: true });
    if (reads.total > 1) {
      rereads.push({
        bookId,
        dates: [
          ...reads.repeatedEvents.map((event) => event.date),
          ...(reads.repeatedYear ? [reads.repeatedYear] : []),
        ].sort(),
        undated: reads.undatedRereads,
      });
    }
    // Keep the Reader ID on matching editions so the same finish counts
    // once, while a later reread can still appear in its own year.
    if (includes("Goodreads") && b.goodreadsReads > 0) {
      if (!b.goodreadsDate) undatedFinishes.add(bookId);
      else
        for (const date of b.days.Goodreads) {
          if (date.length < 10) {
            monthFinishes.push({ bookId, month: date });
            continue;
          }
          native.finishes.push({
            bookId,
            source: "Goodreads",
            timestamp: new Date(date + "T00:00").getTime(),
          });
        }
    }
    for (const app of ["Readest", "Play Books"] as const) {
      if (includes(app)) for (const date of b.days[app]) days.add(date);
    }
    if (!source && b.recalledFinish && !b.finish) recalledFinishes.add(bookId);
    if (includes("Libby")) {
      for (const date of b.days.Libby) days.add(date);
      for (const total of b.libbyTimes) {
        times.push({ bookId, source: "Libby", ms: total.ms, period: periodFor(total.days) });
      }
    }
    if (includes("Kindle")) {
      for (const date of b.days.Kindle) days.add(date);
      let remaining = b.time.Kindle;
      for (const e of b.events) {
        if (e.source !== "Kindle" || !e.activeMs) continue;
        times.push({ bookId, source: "Kindle", ms: e.activeMs, period: e.date });
        remaining -= e.activeMs;
      }
      if (remaining > 0) {
        // Last positions can rule out a period, but aren't evidence of a reading day.
        const positions =
          b.kindle?.timers?.flatMap((t) => (t.lastPositionDate ? [t.lastPositionDate] : [])) ?? [];
        const period = b.days.Kindle.length ? periodFor([...b.days.Kindle, ...positions]) : "";
        times.push({ bookId, source: "Kindle", ms: remaining, period });
      }
    }
  }
  return {
    native,
    byId,
    history: { times, days, monthFinishes, undatedFinishes, recalledFinishes, rereads },
  };
}
