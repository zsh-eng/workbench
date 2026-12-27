import { playLocations, type Position } from "./play-position";
import type { Book } from "@/data/books";
import type { ImportedHistory } from "@workbench/reader-history";
import type { Highlight } from "@/types/highlight";
import type { HighlightColor } from "@/lib/highlight-constants";

export type Work = ImportedHistory["books"][number];
export type Origin = "Kindle" | "Libby" | "Play Books" | "Readest";
export interface Mark {
  id: string;
  source: Origin;
  text: string;
  date: string | null;
  note: string;
  volume?: string;
  page?: number;
  pageBand?: number;
  edition?: string;
  chapter?: string;
  color?: HighlightColor;
}
export function collectMarks(work: Work) {
  const marks: Mark[] = [];
  work.libby.forEach((edition, j) =>
    edition.marks.forEach((m, i) => {
      if (m.kind !== "bookmark" && m.text.trim())
        marks.push({
          ...m,
          id: "libby:" + work.id + ":" + j + ":" + i,
          source: "Libby",
          color: m.color === "#FFE0EC" ? "magenta" : "yellow",
        });
    }),
  );
  work.kindle?.marks.forEach((m, i) =>
    marks.push({ ...m, id: "kindle:" + work.id + ":" + i, source: "Kindle" }),
  );
  work.playBooks?.marks.forEach((m, i) => {
    if (m.kind === "highlight")
      marks.push({ ...m, id: "play-books:" + work.id + ":" + i, source: "Play Books" });
  });
  work.readest?.marks.forEach((m, i) => {
    if (m.kind === "highlight")
      marks.push({ ...m, id: "readest:" + work.id + ":" + i, source: "Readest" });
  });
  return marks;
}
export function clean(s: string) {
  return s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}
function authorParts(s: string) {
  return s.split(",").reverse().join(" ").trim().split(/\s+/).map(clean).filter(Boolean);
}
type Identity = Pick<Book, "title" | "author" | "id">;
export function candidate(book: Identity, works: Work[]) {
  const explicit = works.find((w) => w.readerId === book.id);
  if (explicit) return { work: explicit, required: 0 };
  const title = clean(book.title.split(":")[0]!);
  const a = authorParts(book.author);
  if (
    !title ||
    title === "untitled" ||
    !a.length ||
    ["unknownauthor", "unknown", "anonymous"].includes(a.join(""))
  )
    return;
  const matches = works.filter((w) => {
    if (clean(w.title.split(":")[0]!) !== title) return false;
    const b = authorParts(w.author);
    return (
      a.join("") === b.join("") ||
      (Math.min(a.length, b.length) === 2 && a[0] === b[0] && a.at(-1) === b.at(-1))
    );
  });
  if (matches.length !== 1) return;
  const work = matches[0]!;
  const exact =
    clean(work.title) === clean(book.title) && authorParts(work.author).join("") === a.join("");
  return { work, required: exact ? 1 : 2 };
}
export interface Passage {
  highlight: Highlight;
  marks: Mark[];
}
export interface Option {
  highlight: Highlight;
  before: string;
  after: string;
}
export interface Ambiguous {
  mark: Mark;
  choices: Option[];
  choiceKey?: string;
  legacyIndex?: number;
}
export interface Result {
  workId?: string;
  file: string;
  bookId: string;
  passages: Passage[];
  review: Ambiguous[];
}
export type Chapter = { title: string; spineItemId: string; text: string; sourceLength?: number };
const words = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
function fold(s: string) {
  return s.normalize("NFKC").toLowerCase().replaceAll("’", "'");
}
export function sameRange(a: Highlight, b: Highlight) {
  return (
    a.bookId === b.bookId &&
    a.spineItemId === b.spineItemId &&
    a.startOffset === b.startOffset &&
    a.endOffset === b.endOffset
  );
}
// Match complete words chapter by chapter, retaining UTF-16 offsets in the
// original Reader text. Never infer an occurrence from a percentage alone.
export function matcher(
  book: Pick<Book, "id" | "sourceFileId">,
  work: Work,
  required: number,
  marks = collectMarks(work),
  usePages = true,
) {
  const queries = marks.map((mark) => {
    const tokens = (mark.text.match(words) ?? []).map(fold);
    // Some exports inline reference numbers that the EPUB keeps out of
    // the text. Only allow omitting a bracketed reference in long prose.
    const variants = [tokens];
    const prose = mark.text.replace(/(\p{L})\[\d{1,3}\](?=\s|[—–,.:;])/gu, "$1");
    if (prose !== mark.text) {
      const plain = (prose.match(words) ?? []).map(fold);
      if (plain.length >= 8 && plain.join("").length >= 36) variants.push(plain);
    }
    return {
      mark,
      tokens,
      variants,
      short: tokens.length < 4 || tokens.join("").length < 18,
      hits: [] as (Option & Position & { chapter: string })[],
      overflow: false,
    };
  });
  const byStart = new Map<string, typeof queries>();
  for (const q of queries) {
    const first = q.tokens[0];
    if (!first) continue;
    const group = byStart.get(first) ?? [];
    group.push(q);
    byStart.set(first, group);
  }
  const chapterCounts = new Map<string, number>();
  let pageStart = 1;
  function scan({ title, spineItemId, text, sourceLength = text.length }: Chapter, index: number) {
    const base = pageStart;
    pageStart += Math.max(1, Math.ceil(sourceLength / 2000));
    const label = clean(title);
    chapterCounts.set(label, (chapterCounts.get(label) ?? 0) + 1);
    const starts: number[] = [],
      tokens: string[] = [],
      ends: number[] = [];
    for (const m of text.matchAll(words)) {
      starts.push(m.index);
      ends.push(m.index + m[0].length);
      tokens.push(fold(m[0]));
    }
    for (let pos = 0; pos < tokens.length; pos++) {
      const word = tokens[pos]!;
      const first = word.replace(/(\p{L})\d{1,3}$/u, "$1");
      const group = byStart.get(word);
      const refs = first !== word ? byStart.get(first) : undefined;
      if (!group && !refs) continue;
      for (const q of refs ? [...(group ?? []), ...refs] : group!) {
        if (q.overflow) continue;
        const located = usePages && q.mark.source === "Play Books" && !!q.mark.page;
        const matched = q.variants.find((variant) =>
          variant.every((v, i) => {
            const actual = tokens[pos + i];
            if (v === actual) return true;
            if (!located || i !== variant.length - 1 || !actual?.startsWith(v)) return false;
            const suffix = actual.slice(v.length);
            // Exported text can stop inside the final word or before a superscript.
            return (
              (/^\p{L}{4,}\d?$/u.test(v) && /^\d{1,3}$/.test(suffix)) ||
              (/^\p{L}+$/u.test(actual) && variant.length >= 5 && variant.join("").length >= 24)
            );
          }),
        );
        if (!matched) continue;
        if (q.hits.length >= (located ? 256 : 16)) {
          q.overflow = true;
          continue;
        }
        const last = pos + matched.length - 1;
        const partial = matched.at(-1) !== tokens[last];
        const startOffset = starts[pos]!;
        const endOffset = partial ? starts[last]! + matched.at(-1)!.length : ends[last]!;
        if (partial && fold(text.slice(starts[last], endOffset)) !== matched.at(-1)) continue;
        const before = text.slice(Math.max(0, startOffset - 60), startOffset),
          after = text.slice(endOffset, endOffset + 60);
        q.hits.push({
          chapter: title,
          spine: index,
          partial,
          pageEstimate: base + ((startOffset / text.length) * sourceLength) / 2000,
          before,
          after,
          highlight: {
            id: "earlier-" + index + "-" + startOffset + "-" + endOffset,
            bookId: book.id,
            spineItemId,
            startOffset,
            endOffset,
            selectedText: text.slice(startOffset, endOffset),
            textBefore: before,
            textAfter: after,
            color: q.mark.color ?? "yellow",
            createdAt: 0,
          },
        });
      }
    }
  }
  function result(): Result | null {
    const locations = playLocations(usePages ? queries : []);
    const witnesses: Highlight[] = [];
    for (const q of queries) {
      if (
        locations.get(q)?.length === 0 ||
        q.hits.length !== 1 ||
        q.hits[0]!.partial ||
        q.tokens.length < 8 ||
        q.tokens.join("").length < 36
      )
        continue;
      const h = q.hits[0]!.highlight;
      if (
        witnesses.every(
          (w) =>
            w.spineItemId !== h.spineItemId ||
            h.endOffset <= w.startOffset ||
            h.startOffset >= w.endOffset,
        )
      )
        witnesses.push(h);
    }
    // Exact metadata without a long independent witness only earns a
    // suggestion. Never project a weak match until the reader confirms it.

    const supported = new Set(
      queries
        .filter((q) => locations.get(q)?.length === 1 && q.hits.length === 1 && !q.hits[0]!.partial)
        .map((q) => q.mark.page),
    );
    const suggestOnly = witnesses.length < required && supported.size < 5;
    if (required > 1 && suggestOnly) return null;
    const grouped = new Map<string, Passage>(),
      review: Ambiguous[] = [];
    for (const q of queries) {
      const { mark, short, overflow } = q;
      const fitted = locations.get(q);
      const hits = fitted ?? q.hits.filter((h) => !h.partial);
      if (overflow || !hits.length || hits.length > 16) continue;
      const chapter = mark.chapter && clean(mark.chapter);
      const inChapter = chapter ? hits.filter((h) => clean(h.chapter) === chapter) : [];
      const chosen =
        hits.length === 1 && (!short || fitted)
          ? hits[0]
          : inChapter.length === 1 &&
              chapter &&
              chapter.length >= 4 &&
              chapterCounts.get(chapter) === 1 &&
              !/^chapter[0-9ivxl]+$/.test(chapter)
            ? inChapter[0]
            : undefined;
      if (suggestOnly || !chosen) {
        review.push({ mark, choices: hits });
        continue;
      }
      const h = chosen.highlight;
      const passage = grouped.get(h.id) ?? { highlight: h, marks: [] };
      passage.marks.push(mark);
      grouped.set(h.id, passage);
    }
    return {
      workId: work.id,
      file: book.sourceFileId,
      bookId: book.id,
      passages: [...grouped.values()],
      review,
    };
  }
  return { scan, result };
}

// Numeric preference keys used to refer to the old review order. Both scans
// share the same source marks. Preserve only the reader's explicit overrides,
// even when a whole edition no longer passes the automatic placement checks.
export function preserveChoices(
  current: Result | undefined,
  previous: Result,
  saved: Record<string, string>,
): Result {
  const overrides = previous.review.flatMap((item, i) => {
    if (!item.choices.some((c) => c.highlight.id === saved[i])) return [];
    // A peer can have picked a page-supported option that wasn't available
    // to the older matcher. Keep those options alongside the legacy ones.
    const choices = [...item.choices];
    const additional = current?.review.find((r) => r.mark === item.mark)?.choices ?? [];
    for (const option of additional)
      if (!choices.some((c) => c.highlight.id === option.highlight.id)) choices.push(option);
    const auto = current?.passages.find((p) => p.marks.includes(item.mark))?.highlight;
    if (auto && !choices.some((c) => c.highlight.id === auto.id))
      choices.push({
        highlight: { ...auto },
        before: auto.textBefore ?? "",
        after: auto.textAfter ?? "",
      });
    return [{ ...item, choices, legacyIndex: i }];
  });
  const marks = new Set(overrides.map((item) => item.mark));
  return {
    bookId: previous.bookId,
    workId: previous.workId,
    file: previous.file,
    passages: (current?.passages ?? [])
      .map((p) => ({ ...p, marks: p.marks.filter((m) => !marks.has(m)) }))
      .filter((p) => p.marks.length),
    review: [...(current?.review ?? []).filter((item) => !marks.has(item.mark)), ...overrides],
  };
}
