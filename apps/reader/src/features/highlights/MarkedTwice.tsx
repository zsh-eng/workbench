import type { ImportedSource } from "@/features/journal/snapshot";
import { useMemo } from "react";

type Selection = {
  book: { id: string; title: string; author: string };
  id: string;
  imported?: ImportedSource;
  passage: string | null;
  note: string | null;
  chapter: string;
  createdAt: number | null;
};
type Segment = { entry: Selection; start: number; end: number };
type Pair = { left: Segment; right: Segment };

// Index runs of twelve words within a work. An exact shorter selection
// needs eight words. Keep both originals, including different boundaries.
export function findPairs(entries: Selection[]) {
  const books = new Map<string, Selection[]>();
  for (const entry of entries) {
    if (!entry.passage) continue;
    const group = books.get(entry.book.id) ?? [];
    group.push(entry);
    books.set(entry.book.id, group);
  }
  const pairs: Pair[] = [];
  for (const group of books.values()) {
    if (new Set(group.map((e) => e.imported)).size < 2) continue;
    const index = new Map<string, Segment[]>();
    for (const entry of group) {
      const words = [...entry.passage!.matchAll(/[\p{L}\p{N}_]+/gu)];
      if (words.length < 8) continue;
      const tokens = words.map((w) => w[0].normalize("NFKC").toLowerCase());
      const size = Math.min(12, words.length);
      const found = new Map<Selection, Pair>();
      for (let i = 0; i <= words.length - size; i++) {
        const key = tokens.slice(i, i + size).join(" ");
        const segments = index.get(key) ?? [];
        const last = words[i + size - 1];
        const right = {
          entry,
          start: words[i].index,
          end: last.index + last[0].length,
        };
        for (const left of segments) {
          if (left.entry.imported === entry.imported) continue;
          const prev = found.get(left.entry);
          if (!prev) found.set(left.entry, { left: { ...left }, right: { ...right } });
          else if (
            left.start <= prev.left.end &&
            right.start <= prev.right.end &&
            left.end >= prev.left.end
          ) {
            prev.left.end = left.end;
            prev.right.end = right.end;
          }
        }
        segments.push(right);
        index.set(key, segments);
      }
      pairs.push(...found.values());
    }
  }
  return pairs;
}
function Excerpt({ segment }: { segment: Segment }) {
  const { entry: e, start, end } = segment;
  const text = e.passage!;
  const date =
    e.createdAt === null
      ? "Undated"
      : new Date(e.createdAt).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });
  return (
    <div className="min-w-0">
      <div className="mb-2 flex justify-between gap-3 text-[13px] text-muted-foreground">
        <span>{e.imported ? e.chapter : "Reader"}</span>
        <span className="shrink-0">{date}</span>
      </div>
      <blockquote className="font-serif text-lg leading-relaxed whitespace-pre-line wrap-anywhere">
        {text.slice(0, start)}
        <mark className="bg-foreground/10 text-inherit">{text.slice(start, end)}</mark>
        {text.slice(end)}
      </blockquote>
      {e.note && (
        <p className="mt-2 border-l-2 pl-3 text-sm whitespace-pre-line wrap-anywhere">{e.note}</p>
      )}
    </div>
  );
}
export function MarkedTwice({ entries, terms }: { entries: Selection[]; terms: string }) {
  const pairs = useMemo(() => findPairs(entries), [entries]);
  const words = terms.trim().toLowerCase().split(/\s+/);
  const visible = pairs.filter(({ left, right }) => {
    const { title, author } = left.entry.book;
    const haystack = [
      title,
      author,
      left.entry.passage,
      right.entry.passage,
      left.entry.note,
      right.entry.note,
    ]
      .join(" ")
      .toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
  return (
    <section className="mt-6 max-w-4xl" aria-label="Marked twice">
      <h2 className="font-serif text-2xl">Marked twice</h2>
      <p className="mt-1 text-sm text-muted-foreground" role="status">
        {visible.length
          ? visible.length +
            (visible.length === 1 ? " pair" : " pairs") +
            " · Shared words are shaded."
          : terms
            ? "No matching pairs."
            : "Passages you highlight across sources will appear here."}
      </p>
      {visible.map(({ left, right }, i) => {
        const b = left.entry.book;
        return (
          <article
            key={JSON.stringify([left.entry.id, right.entry.id])}
            className="mt-6 border-t py-5"
          >
            {visible[i - 1]?.left.entry.book.id !== b.id && (
              <div className="mb-5">
                <h3 className="text-base font-medium">{b.title}</h3>
                <p className="text-sm text-muted-foreground">{b.author}</p>
              </div>
            )}
            <div className="grid gap-6 md:grid-cols-2 md:gap-10">
              <Excerpt segment={left} />
              <Excerpt segment={right} />
            </div>
          </article>
        );
      })}
    </section>
  );
}
