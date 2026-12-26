import { duration, sources, type Book, type Source } from "./snapshot";

export type Entry = {
  book: Book;
  when: string;
  excerpt?: string;
  label: string;
  icons: Source[];
};
export type Month = { key: string; entries: Entry[] };

export function entryFor(book: Book, period: string, when: string): Entry {
  const marks = book.marks.filter(
    (m) => !m.reference && m.date.startsWith(period) && m.kind === "highlight",
  );
  const events = book.events.filter((e) => e.date.startsWith(period));
  const finished = events.some((e) => e.finish);
  const review = finished && events.some((e) => e.source === "Goodreads") && book.review.trim();
  const time = events.reduce((sum, e) => sum + (e.activeMs ?? 0), 0);
  const origins = sources.filter((s) => book.days[s].some((d) => d.startsWith(period)));
  const label = [
    review
      ? "Your review"
      : marks.length
        ? marks.length + (marks.length === 1 ? " highlight" : " highlights")
        : null,
    time ? duration(time / 60000) : null,
    events.some((e) => e.reread) ? "Finished rereading" : finished ? "Finished" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    book,
    when,
    excerpt: review || marks[0]?.text,
    label:
      label ||
      (origins.includes("NLB")
        ? events
            .filter((e) => e.source === "NLB")
            .sort((a, b) => a.date.localeCompare(b.date))
            .map((e) => e.detail)
            .join(" · ")
        : "") ||
      events.find((e) => e.detail.startsWith("Started") || e.detail === "Stopped reading")
        ?.detail ||
      origins.join(" · "),
    icons: review
      ? ["Goodreads"]
      : marks.length
        ? [...new Set(marks.map((m) => m.source))]
        : origins,
  };
}

// Each work appears once per month, anchored to its latest observed day.
export function monthsFor(books: Book[]): Month[] {
  const months = new Map<string, Entry[]>();
  for (const book of books) {
    const latest = new Map<string, string>();
    for (const day of book.active) latest.set(day.slice(0, 7), day);
    for (const [key, when] of latest) {
      const entries = months.get(key) ?? [];
      entries.push(entryFor(book, key, when));
      months.set(key, entries);
    }
  }
  return [...months]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, entries]) => ({
      key,
      entries: entries.sort((a, b) => b.when.localeCompare(a.when)),
    }));
}
