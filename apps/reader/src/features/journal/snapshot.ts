import { matchEditions } from "../earlier/editions";
import type { Edition } from "../earlier/store";
import { bookReadingVisits } from "@/lib/reading-session-stats";
import type { ImportedHistory, journalRecords } from "@/data/journal";
import type { ReadingStatus } from "@/types/reading-state";

export const sources = [
  "Reader",
  "Libby",
  "Kindle",
  "Play Books",
  "Readest",
  "NLB",
  "Goodreads",
] as const;
export type Source = (typeof sources)[number];
export type ImportedSource = Exclude<Source, "Goodreads" | "Reader" | "NLB">;
export const sourceKey = (source: string) => source.toLowerCase().replaceAll(" ", "-");
export function playLocation(mark: { page?: number; edition?: string }) {
  return [mark.edition, mark.page ? "p. " + mark.page : ""].filter(Boolean).join(" · ");
}
type External = ImportedHistory["books"][number];
type Records = Awaited<ReturnType<typeof journalRecords>>;
export type Mark = External["libby"][number]["marks"][number] & {
  source: Source;
  importedId?: string;
  reference?: boolean;
  modifiedAt?: number;
  edition?: string;
  page?: number;
};
type Event = {
  source: Source;
  detail: string;
  date: string;
  extra: string;
  finish?: boolean;
  restart?: boolean;
  matchedFinish?: boolean;
  reread?: boolean;
  activeMs?: number;
};
export interface Book {
  id: string;
  readerId?: string;
  title: string;
  author: string;
  cover: string | null;
  review: string;
  goodreadsDate: string;
  goodreadsReads: number;
  readerFinishIds?: string[];
  goodreadsThrough?: string;
  reads: number;
  stars: number | null;
  goodreadsRating?: number;
  readerRating?: number;
  shelf?: string;
  recalledFinish?: boolean;
  recalledReads?: number;
  reconstructedYear?: string;
  finish: string;
  last: string;
  active: string[];
  // Boundaries are exclusive. Preserve a previous finish and a later retry.
  stopped?: { after: string; before?: string }[];
  days: Record<Source, string[]>;
  sources: Source[];
  status: string;
  marks: Mark[];
  libbyTimes: { ms: number; days: string[] }[];
  time: Record<"Reader" | "Libby" | "Kindle", number>;
  context?: string;
  nlb?: External["nlb"];
  events: Event[];
  kindle?: Pick<NonNullable<External["kindle"]>, "timers" | "lookups">;
  playTitles?: string[];
  libby?: External["libby"];
}
const status: Record<ReadingStatus, string> = {
  "want-to-read": "Want to read",
  reading: "Reading",
  dnf: "DNF",
  finished: "Finished",
};
const action: Record<ReadingStatus, string> = {
  "want-to-read": "Want to read",
  reading: "Started reading",
  dnf: "Stopped reading",
  finished: "Finished",
};
const shelves = new Map([
  ["read", "Finished"],
  ["to-read", "Want to read"],
  ["currently-reading", "Reading"],
  ["did-not-finish", "DNF"],
  ["half-read", "Partly read"],
]);
export function shelfName(key: string) {
  const words = key.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function date(ms: number) {
  const d = new Date(ms);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function duration(minutes: number) {
  const m = Math.round(minutes);
  return (
    [m >= 60 ? Math.floor(m / 60) + "h" : "", m % 60 ? (m % 60) + "m" : ""]
      .filter(Boolean)
      .join(" ") || "<1m"
  );
}
function blank(id: string, title: string, author: string): Book {
  return {
    id,
    title,
    author,
    cover: null,
    review: "",
    goodreadsDate: "",
    goodreadsReads: 0,
    reads: 0,
    stars: null,
    finish: "",
    last: "",
    active: [],
    days: {
      Reader: [],
      Libby: [],
      Kindle: [],
      "Play Books": [],
      Readest: [],
      NLB: [],
      Goodreads: [],
    },
    sources: [],
    status: "On shelf",
    marks: [],
    libbyTimes: [],
    time: { Reader: 0, Libby: 0, Kindle: 0 },
    events: [],
  };
}
function externalBook(row: External, cutoff?: string, goodreadsThrough?: string) {
  const b = blank("external:" + row.id, row.title, row.author);
  const g = row.goodreads;
  b.cover = row.cover;
  b.context = row.context;
  if (row.nlb) {
    b.sources.push("NLB");
    b.nlb = row.nlb;
    for (const loan of row.nlb) {
      b.events.push({ source: "NLB", date: loan.borrowed, detail: "Borrowed in print", extra: "" });
      if (loan.returned)
        b.events.push({ source: "NLB", date: loan.returned, detail: "Returned", extra: "" });
    }
  }
  if (row.readest) {
    b.sources.push("Readest");
    for (const [index, m] of row.readest.marks.entries())
      b.marks.push({
        importedId: "readest:" + row.id + ":" + index,
        ...m,
        source: "Readest",
        color: "",
        chapter: [m.chapter, playLocation(m)].filter(Boolean).join(" · "),
      });
  }
  if (row.libby.length) {
    b.sources.push("Libby");
    b.libby = row.libby;
  }
  if (g) {
    b.sources.push("Goodreads");
    b.stars = g.rating || null;
    b.goodreadsRating = g.rating || undefined;
    b.review = g.review;
    const dates = [
      ...(g.yearsRead ?? []),
      ...(g.datesRead ?? (g.dateRead ? [g.dateRead] : [])),
    ].sort();
    b.goodreadsDate = dates.at(-1) ?? "";
    b.goodreadsThrough = goodreadsThrough;
    b.shelf = g.shelf;
    b.status = shelves.get(g.shelf) ?? "On shelf";
    if (g.shelf === "did-not-finish") b.stopped = [{ after: "" }];
    // A later shelf change can leave a past finish and an open reread.
    // Only count dated finishes outside Read, never the open attempt.
    const onRead = g.shelf === "read";
    const pastFinish =
      ["half-read", "currently-reading", "to-read"].includes(g.shelf) &&
      dates.length > 0 &&
      (g.readCount ?? 0) > 0;
    const finished = onRead || pastFinish;
    b.goodreadsReads = onRead
      ? Math.max(1, dates.length, g.readCount ?? 1)
      : pastFinish
        ? dates.length
        : 0;
    b.finish = finished ? b.goodreadsDate : "";
    for (const date of finished && dates.length ? dates : [""])
      b.events.push({
        source: "Goodreads",
        detail: finished ? "Marked read" : shelfName(g.shelf),
        date,
        extra: [
          g.rating ? "★ " + g.rating : "",
          b.goodreadsReads > 1 ? b.goodreadsReads + " reads" : "",
        ]
          .filter(Boolean)
          .join(" · "),
        finish: finished,
      });
    if (finished && dates.length) {
      b.days.Goodreads.push(...dates);
      b.readerFinishIds = g.readerFinishIds;
    }
  }
  if (row.playBooks) {
    b.sources.push("Play Books");
    b.playTitles = row.playBooks.titles;
    for (const [i, m] of row.playBooks.marks.entries()) {
      b.marks.push({
        ...m,
        importedId: "play-books:" + row.id + ":" + i,
        source: "Play Books",
        chapter: playLocation(m),
        color: "",
      });
    }
  }
  if (row.kindle) {
    const { sent, days, marks } = row.kindle;
    b.sources.push("Kindle");
    // Multiple device copies and daily exports can overlap. Use the largest
    // observed total, never distribute a cumulative timer over calendar days.
    b.time.Kindle = days.reduce((sum, d) => sum + d.minutes * 60000, 0);
    for (const timer of row.kindle.timers ?? [])
      b.time.Kindle = Math.max(b.time.Kindle, timer.milliseconds);
    b.kindle = { timers: row.kindle.timers, lookups: row.kindle.lookups };
    for (const date of new Set(sent))
      b.events.push({
        source: "Kindle",
        date,
        detail: "Sent to Kindle",
        extra: "",
      });
    for (const { date, minutes } of days) {
      b.days.Kindle.push(date);
      b.events.push({
        source: "Kindle",
        date,
        detail: duration(minutes) + " recorded",
        activeMs: minutes * 60000,
        extra: "",
      });
    }
    for (const [index, m] of marks.entries())
      b.marks.push({
        importedId: "kindle:" + row.id + ":" + index,
        source: "Kindle",
        date: m.date ?? "",
        text: m.text,
        note: m.note,
        kind: "highlight",
        color: "",
        chapter: m.location ? "Loc. " + m.location.toLocaleString() : "",
      });
    if (!days.length && !sent.length && !row.kindle.timers?.length && marks.length)
      b.events.push({
        source: "Kindle",
        date: "",
        detail: "Kindle highlights",
        extra: marks.some((m) => m.date) ? "" : "Dates unknown",
      });
  }
  for (const [loanIndex, l] of row.libby.entries()) {
    const reference = (day: string) => !!cutoff && day >= cutoff;
    const lookup = l.activity === "look" || !!(l.started && reference(l.started));
    if (!lookup && l.activity === "read" && l.format === "ebook" && l.minutes) {
      const ms = l.minutes * 60000;
      b.time.Libby += ms;
      const days = l.marks.map((m) => m.date).filter((d) => !reference(d));
      if (l.started) days.push(l.started);
      b.libbyTimes.push({ ms, days });
    }
    for (const day of l.borrowed)
      b.events.push({
        source: "Libby",
        date: day,
        detail: "Borrowed " + l.format,
        extra: "",
      });
    if (l.started && l.minutes) {
      b.events.push({
        source: "Libby",
        date: l.started,
        detail: lookup ? "Consulted " + l.format : "Started " + l.format,
        extra: lookup
          ? "Reference only"
          : duration(l.minutes) + " total · " + l.pickups + " pickups",
      });
      if (!lookup && l.activity === "read") b.days.Libby.push(l.started);
    }
    if (l.position !== null)
      b.events.push({
        source: "Libby",
        detail: "Last " + l.format + " position",
        date: "",
        extra: (l.position * 100).toFixed(1) + "%",
      });
    if (!lookup && l.activity === "read" && ["On shelf", "Want to read"].includes(b.status))
      b.status = "Partly read";
    for (const [index, m] of l.marks.entries())
      b.marks.push({
        importedId: "libby:" + row.id + ":" + loanIndex + ":" + index,
        ...m,
        source: "Libby",
        reference: lookup || reference(m.date),
      });
  }
  if (
    (row.libby.length || row.nlb) &&
    !row.readest &&
    !row.playBooks?.marks.length &&
    !row.kindle?.marks.length &&
    !row.kindle?.days.length &&
    !row.kindle?.timers?.length &&
    !row.kindle?.lookups &&
    row.libby.every((l) => l.activity === "loan") &&
    ["On shelf", "Want to read"].includes(b.status)
  )
    b.status = "Loan only";
  if (row.recalledPartial) b.status = "Partly read";
  if (row.reconstructedYear) b.reconstructedYear = row.reconstructedYear;
  if (row.recalledReads) b.recalledReads = row.recalledReads;
  if (row.recalledFinish || row.recalledReads) {
    b.recalledFinish = true;
    b.stopped = undefined;
    b.status = "Finished";
  }
  return b;
}

export function journalBooks(
  records: Records,
  history: ImportedHistory | null,
  editions?: ReadonlyMap<string, Pick<Edition, "bookId" | "workId" | "passages" | "separate">>,
): Book[] {
  const rows = history?.books ?? [];
  const books = rows.map((row) =>
    externalBook(row, history?.readerFrom, history?.goodreadsThrough),
  );
  const matched = matchEditions(records.books, rows, editions);
  const native = new Map<string, Book>();
  rows.forEach((row, i) => {
    const reader = matched.get(row);
    if (reader) {
      native.set(reader.id, books[i]);
      books[i].readerId = reader.id;
    }
    // Combine confirmed copies in the work timeline. A suggestion alone
    // must not move an unrelated Reader score or status onto this work.
    for (const edition of editions?.values() ?? [])
      if (!edition.separate && edition.passages.length && edition.workId === row.id)
        native.set(edition.bookId, books[i]);
  });
  for (const r of records.books) {
    let b = native.get(r.id);
    if (!b) {
      b = blank("reader:" + r.id, r.title, r.author);
      books.push(b);
    }
    b.readerId ??= r.id;
    if (!b.sources.includes("Reader")) b.sources.unshift("Reader");
    if (b.status === "Loan only")
      b.status = b.shelf ? (shelves.get(b.shelf) ?? "On shelf") : "On shelf";
    if (r.rating) {
      b.readerRating = r.rating;
      b.stars = r.rating;
    }
    native.set(r.id, b);
  }
  // A new Reading transition after Finished is deliberate. Opening the book
  // and returning to an old passage never changes this log.
  const previous = new Map<Book, ReadingStatus>();
  for (const state of [...records.states].sort((a, b) => a.timestamp - b.timestamp)) {
    const b = native.get(state.bookId);
    if (!b) continue;
    const when = date(state.timestamp);
    const finished = state.status === "finished";
    if (state.status === "reading" && previous.get(b) === "reading") continue;
    const restart = state.status === "reading" && previous.get(b) === "finished";
    previous.set(b, state.status);
    const stopped = b.stopped?.at(-1);
    if (state.status === "dnf") {
      if (!stopped || (stopped.before && stopped.before <= when)) {
        // The imported finish may be newer than this entire Reader attempt.
        // In that case bracket the gap with the two real finishes.
        const laterFinish = b.finish > when;
        const after = laterFinish
          ? ([...b.events].reverse().find((event) => event.finish && event.date <= when)?.date ??
            "")
          : b.finish;
        (b.stopped ??= []).push({ after, before: laterFinish ? b.finish : undefined });
      }
    } else if (
      stopped &&
      (!stopped.before || when < stopped.before) &&
      (state.status === "reading" || finished)
    ) {
      stopped.before = when;
    }
    b.events.push({
      source: "Reader",
      date: when,
      restart,
      matchedFinish: finished && b.readerFinishIds?.includes(state.id),
      detail: restart ? "Started rereading" : action[state.status],
      extra: "",
      finish: finished,
    });
    if (state.status !== "want-to-read") b.days.Reader.push(when);
    if (finished && when > b.finish) b.finish = when;
    b.status = status[state.status];
  }
  // Fold nearby returns before grouping. Marks and finishes stand on their own.
  const visits = new Map<Book, Map<string, number>>();
  for (const s of bookReadingVisits(records.sessions, Date.now())) {
    const b = native.get(s.bookId);
    if (!b) continue;
    b.time.Reader += s.activeMs;
    const days = visits.get(b) ?? new Map<string, number>();
    const day = date(s.startedAt);
    days.set(day, (days.get(day) ?? 0) + s.activeMs);
    visits.set(b, days);
  }
  for (const [book, days] of visits) {
    for (const [day, activeMs] of days) {
      book.days.Reader.push(day);
      book.events.push({
        source: "Reader",
        date: day,
        activeMs,
        detail: duration(activeMs / 60000),
        extra: "",
      });
    }
  }
  for (const h of records.highlights) {
    native.get(h.bookId)?.marks.push({
      source: "Reader",
      date: date(h.createdAt),
      text: h.selectedText,
      note: "",
      kind: "highlight",
      color: h.color,
      chapter: "",
    });
  }
  for (const n of records.notes) {
    native.get(n.bookId)?.marks.push({
      source: "Reader",
      date: date(n.createdAt),
      text: n.kind === "note" ? (n.quote?.text ?? "") : "",
      note: n.kind === "note" ? n.content : "",
      kind: n.kind,
      color: n.kind === "note" ? (n.quote?.color ?? "") : "",
      chapter: "",
    });
  }
  for (const b of books) {
    labelFinishes(b);
    b.marks.sort((x, y) => y.date.localeCompare(x.date));
    for (const m of b.marks) if (m.date && !m.reference) b.days[m.source].push(m.date);
    b.active = [...new Set(Object.values(b.days).flat())].sort();
    b.last = b.active.at(-1) ?? "";
  }
  return books;
}

// The same finish can be recorded in both sources. Undated imports may
// overlap Reader, so use their count as a floor and never assign them dates.
export function completedReads(book: Book, source?: Source) {
  const nativeDays = new Set<string>();
  const dated: Event[] = [];
  let restarted = false;
  for (const event of book.events) {
    if (event.source !== "Reader" || (source && source !== "Reader")) continue;
    if (event.restart) restarted = true;
    if (!event.finish) continue;
    if (!source && event.matchedFinish) {
      restarted = false;
      continue;
    }
    if (restarted || !nativeDays.has(event.date)) dated.push(event);
    nativeDays.add(event.date);
    restarted = false;
  }
  const includeGoodreads = !source || source === "Goodreads";
  const imported = Math.max(
    includeGoodreads ? book.goodreadsReads : 0,
    !source && book.recalledFinish ? (book.recalledReads ?? 1) : 0,
  );
  if (includeGoodreads) {
    for (const event of book.events) {
      if (event.source !== "Goodreads" || !event.finish || !event.date) continue;
      if (nativeDays.has(event.date)) continue;
      if (
        event.date.length < 10 &&
        [...nativeDays].some(
          (day) =>
            day.startsWith(event.date) && (!book.goodreadsThrough || day <= book.goodreadsThrough),
        )
      )
        continue;
      dated.push(event);
    }
  }
  dated.sort((a, b) => a.date.localeCompare(b.date));
  // A later Reader finish follows any known pre-export read, even when
  // Goodreads has no date. With no cutoff, assume overlap conservatively.
  const through = book.goodreadsThrough;
  const prior = through ? dated.filter((e) => e.date <= through).length : dated.length;
  // A reconstruction can locate a known read, never add one. Keep it
  // separate from provider events and from the daily activity timeline.
  const year = !source && imported > prior ? book.reconstructedYear : undefined;
  const undated = Math.max(0, imported - prior - (year ? 1 : 0));
  const firstIsUndated = undated > 0 && prior === 0 && !year;
  const firstIsReconstructed = year && (!dated.length || year < dated[0].date);
  const repeatedEvents = dated.slice(firstIsUndated || firstIsReconstructed ? 0 : 1);
  return {
    total: dated.length + undated + (year ? 1 : 0),
    year,
    repeatedYear: firstIsReconstructed ? undefined : year,
    repeatedEvents,
    undatedRereads: firstIsUndated ? undated - 1 : undated,
  };
}

function labelFinishes(book: Book, source?: Source) {
  const { total, repeatedEvents, year } = completedReads(book, source);
  book.reconstructedYear = year;
  if (year && year > book.finish) book.finish = year;
  book.reads = total;
  const repeats = new Set(repeatedEvents);
  for (const event of book.events) {
    if (!event.finish) continue;
    event.reread = repeats.has(event);
    if (event.source === "Reader") event.detail = event.reread ? "Finished rereading" : "Finished";
  }
}

export function readingLabel(book: Book) {
  const finished = book.reads === 2 ? "Read twice" : "Read " + book.reads + " times";
  if (book.finish && book.status === "DNF")
    return (book.reads > 1 ? finished : "Finished") + " · DNF in Reader";
  if (book.reads > 1 && book.status === "Finished") return finished;
  return book.status;
}

// Scope the chart and dated rows, keeping the original work for book details.
export function timelineFor(book: Book, source: Source): Book {
  // Loans have their own timeline. They never establish a reading day.
  const dates =
    source === "NLB"
      ? book.events.filter((e) => e.source === source).map((e) => e.date)
      : book.days[source];
  const scoped = {
    ...book,
    active: [...new Set(dates)].sort(),
    stopped: source === "NLB" ? undefined : book.stopped,
    days: {
      Reader: [],
      Kindle: [],
      Libby: [],
      "Play Books": [],
      Goodreads: [],
      Readest: [],
      NLB: [],
      [source]: dates,
    },
    review: source === "Goodreads" ? book.review : "",
    stars:
      source === "Goodreads"
        ? (book.goodreadsRating ?? null)
        : source === "Reader"
          ? (book.readerRating ?? null)
          : null,
    readerRating: source === "Reader" ? book.readerRating : undefined,
    marks: book.marks.filter((m) => m.source === source),
    events: book.events.filter((e) => e.source === source).map((e) => (e.finish ? { ...e } : e)),
  };
  labelFinishes(scoped, source);
  return scoped;
}
