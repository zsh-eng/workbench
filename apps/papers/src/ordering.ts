import type { Index } from "./context";
import { primary } from "./context";
import type { Paper } from "./model";

export const sorts = [
  ["added", "Date added"],
  ["title", "Title"],
  ["author", "Author"],
  ["year", "Publication year"],
  ["format", "Format"],
  ["last", "Last opened"],
  ["marks", "Annotations"],
  ["notes", "Notes"],
  ["ink", "Most annotated"],
] as const;
export type Field = (typeof sorts)[number][0];
export type Direction = "asc" | "desc";
export const defaultOrder = (field: Field): Direction =>
  field === "title" || field === "author" || field === "format" ? "asc" : "desc";

export function formatOf(edition: ReturnType<typeof primary>, notes: number) {
  if (edition?.pdf) return "PDF";
  if (edition?.html || edition?.markdown || edition?.selectedVersion) return "Article";
  if (edition?.text) return "Text";
  if (edition?.missing) return "Missing";
  return notes ? "Note" : "Record";
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function orderPapers(
  papers: Paper[],
  field: Field,
  order: Direction,
  ix: Index,
  visits: Map<string, number>,
) {
  const direction = order === "asc" ? 1 : -1;
  function value(p: Paper) {
    switch (field) {
      case "author":
        return p.authors[0]?.trim() || null;
      case "year":
        return p.year?.trim() || null;
      case "title":
        return p.title;
      case "format":
        return formatOf(primary(ix.editions.get(p.id)), ix.notes.get(p.id)?.length ?? 0);
      case "added":
        return p.createdAt || null;
      case "last":
        return Math.max(ix.positions.get(p.id)?.updatedAt ?? 0, visits.get(p.id) ?? 0) || null;
      case "notes":
        return ix.notes.get(p.id)?.length ?? 0;
      case "marks":
        return ix.marks.get(p.id)?.length ?? 0;
      case "ink":
        return (ix.marks.get(p.id)?.length ?? 0) + (ix.notes.get(p.id)?.length ?? 0);
    }
  }
  // Precompute lookups once per row. Missing metadata always sorts last.
  return papers
    .map((p) => ({ p, key: value(p) }))
    .sort(({ p: a, key: x }, { p: b, key: y }) => {
      const result =
        x === y
          ? 0
          : x === null
            ? 1
            : y === null
              ? -1
              : direction *
                (typeof x === "number" && typeof y === "number"
                  ? x - y
                  : names.compare(String(x), String(y)));
      return (
        result ||
        b.createdAt - a.createdAt ||
        names.compare(a.title, b.title) ||
        a.id.localeCompare(b.id)
      );
    })
    .map(({ p }) => p);
}
