import type { Book } from "@/data/books";
import { candidate, clean, collectMarks, type Mark, type Work } from "./match";

export interface Volume {
  work: Work;
  required: number;
  start: number;
  end: number;
  marks: Mark[];
  collected: boolean;
}

// A TOC heading proposes a search boundary, never a placement on its own.
// Fragment-only boundaries cannot safely partition the text of a spine item.
export function volumes(
  book: Pick<Book, "id" | "author" | "title" | "manifest" | "spine" | "toc">,
  works: Work[],
): Volume[] {
  const direct = candidate(book, works);
  const single = direct
    ? [
        {
          ...direct,
          start: 0,
          end: book.spine.length,
          marks: collectMarks(direct.work),
          collected: false,
        },
      ]
    : [];
  if (single[0]?.marks.length && single[0].required < 2) return single;
  if (book.toc.length < 2 || !book.author.trim()) return single;
  const names = (s: string) =>
    s
      .split(/[\s,]+/)
      .map(clean)
      .filter(Boolean)
      .sort()
      .join(" ");
  const author = names(book.author);
  if (!author || ["unknown", "author unknown", "anonymous"].includes(author)) return single;
  const byTitle = new Map<string, Work | null>();
  for (const work of works) {
    if (names(work.author) !== author) continue;
    const title = clean(work.title);
    byTitle.set(title, byTitle.has(title) ? null : work);
  }
  const proposed = book.toc.map((t) => byTitle.get(clean(t.label)));
  const count = proposed.filter(Boolean).length;
  if (!count || (count < 2 && !book.toc.some((t) => t.children?.length))) return single;
  if (book.toc.some((t) => t.href.includes("#"))) return [];
  const manifest = new Map(book.manifest.map((m) => [m.id, m.href]));
  const indexes = new Map<string, number>();
  for (const [index, entry] of book.spine.entries()) {
    const href = manifest.get(entry.idref);
    if (href) indexes.set(href, indexes.has(href) ? -1 : index);
  }
  const starts = book.toc.map((t) => indexes.get(t.href.split("#")[0]!) ?? -1);
  if (starts.some((n, i) => n < 0 || (i > 0 && n <= starts[i - 1]!))) return [];
  const parts: Volume[] = [];
  for (const [i, work] of proposed.entries()) {
    if (!work || proposed.indexOf(work) !== proposed.lastIndexOf(work)) continue;
    const start = starts[i]!,
      end = starts[i + 1] ?? book.spine.length;
    if (!book.toc[i]?.children?.length && count < 2) continue;
    const marks = collectMarks(work).map((mark) => ({ ...mark, volume: work.title }));
    if (marks.length) parts.push({ work, start, end, required: 2, marks, collected: true });
  }
  return parts;
}
