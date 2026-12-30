import { useMemo, useState } from "react";
import { ArrowUpRight, Highlighter, Image, MessageSquareText, NotebookPen } from "lucide-react";
import { routeTo, usePapers, type Index, type Marginalia } from "./context";
import { dateLabel, ink } from "./model";
import { SelectMenu } from "./ui";
import { Drafts } from "./notes/drafts";
import { AreaPreview } from "./AreaPreview";
import { Cover } from "./Cover";

export const kinds = [
  ["all", "All entries"],
  ["quotes", "Highlights"],
  ["notes", "Notes"],
  ["comments", "With comments"],
  ["areas", "Areas"],
] as const;
type Kind = (typeof kinds)[number][0];
export const contentOf = (item: Marginalia) =>
  "body" in item
    ? [item.body, ...(item.tags ?? [])].join(" ")
    : [item.quote, item.comment, ...item.tags].join(" ");
export function attribution(item: Marginalia) {
  const author =
    item.origin?.author ||
    (item.origin?.external ? "External annotation" : (item.origin?.app ?? "You"));
  return [author, dateLabel(item.createdAt)].join(" · ");
}
export function noteText(item: Extract<Marginalia, { body: string }>, value = item.body) {
  if (item.origin?.app !== "Papers" || item.markdown) return value;
  return (
    value
      .replace(/^\s*# Notes(?::[^\n]*)?\s*\n+/, "")
      .replace(/^\*Add your notes about this paper here\.\*\s*$/m, "")
      .trim() || value
  );
}
export function excerpt(item: Marginalia) {
  if ("body" in item) {
    const text = noteText(item);
    const preview =
      item.origin?.app === "Papers" || item.markdown
        ? text
            .replace(/^\x60{3}[^\n]*$/gm, "")
            .replace(/^#{1,6}\s+/gm, "")
            .replace(/^\s*[-*]\s+/gm, " • ")
            .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        : text;
    return preview.trim() || "Empty note";
  }
  return item.quote || item.comment || (item.kind === "area" ? "Selected area" : "Page note");
}
export function entryLabel(item: Marginalia) {
  if ("body" in item) return "Note";
  const page = item.pageLabel || item.anchors[0]?.page;
  const label =
    item.kind === "area"
      ? "Area"
      : item.kind === "note"
        ? item.anchors.length
          ? "Page note"
          : "Paragraph note"
        : item.kind === "underline"
          ? "Underline"
          : "Highlight";
  return page ? label + " · p. " + page : label;
}
export function Margins({ query, ix }: { query: string; ix: Index }) {
  const { data, show } = usePapers();
  const [year, setYear] = useState("all");
  const years = useMemo(() => {
    const values = new Set(
      [...data.marks, ...data.notes].map((m) => String(new Date(m.createdAt).getFullYear())),
    );
    return [
      ["all", "Any year"],
      ...[...values]
        .sort()
        .reverse()
        .map((y) => [y, y] as const),
    ] as const;
  }, [data.marks, data.notes]);
  const [kind, setKind] = useState<Kind>("all");
  const [limit, setLimit] = useState(50);
  const shown = useMemo(() => {
    const words = query.toLocaleLowerCase().trim().split(/\s+/);
    return [...data.notes, ...data.marks]
      .filter((item) => {
        const p = ix.papers.get(item.paperId);
        if (
          !p ||
          (year !== "all" && String(new Date(item.createdAt).getFullYear()) !== year) ||
          (kind === "notes" && "quote" in item && item.kind !== "note") ||
          (kind === "quotes" && !("quote" in item && item.quote)) ||
          (kind === "comments" && !("quote" in item && item.comment)) ||
          (kind === "areas" && !("quote" in item && item.kind === "area"))
        )
          return false;
        if (!query) return true;
        const text = [
          p.title,
          p.shortTitle,
          p.coverTitle,
          p.authors.join(" "),
          contentOf(item),
          attribution(item),
        ]
          .join(" ")
          .toLocaleLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [query, kind, ix, data, year]);
  const month = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
  return (
    <div className="history">
      {!query && <Drafts notes={data.notes} write={(_, draft) => show({ type: "write", draft })} />}
      <div className="history-bar">
        <span>{shown.length.toLocaleString()} entries</span>
        {years.length > 2 && (
          <SelectMenu
            label="Year of entry"
            options={years}
            value={year}
            onChange={(y) => {
              setLimit(50);
              setYear(y);
            }}
          />
        )}
        <SelectMenu
          label="Type of entry"
          options={kinds}
          value={kind}
          onChange={(v) => {
            setKind(v);
            setLimit(50);
          }}
        />
      </div>
      {!shown.length && (
        <div className="blank">
          <Highlighter />
          <h2>{query || kind !== "all" ? "No matching entries" : "Your reading history"}</h2>
          <p>Passages you highlight and notes you write will appear here in date order.</p>
        </div>
      )}
      {shown.slice(0, limit).map((item, i) => {
        const p = ix.papers.get(item.paperId)!;
        const stamp = month.format(item.createdAt);
        const start = i === 0 || month.format(shown[i - 1].createdAt) !== stamp;
        const Icon =
          "body" in item
            ? NotebookPen
            : item.kind === "area"
              ? Image
              : item.kind === "note"
                ? MessageSquareText
                : Highlighter;
        return (
          <div key={("body" in item ? "n" : "h") + item.id}>
            {start && <h3>{stamp}</h3>}
            <a className="history-entry" href={routeTo(p.id, item)}>
              <Cover small paper={p} />
              <div className="entry-text">
                <div className="entry-source">{p.title}</div>
                {"quote" in item && item.kind === "area" ? (
                  <AreaPreview item={item} />
                ) : (
                  <div
                    className="entry-excerpt"
                    style={{ borderColor: "color" in item ? ink(item.color) : undefined }}
                  >
                    {excerpt(item)}
                  </div>
                )}
                {"quote" in item && (item.quote || item.kind === "area") && item.comment && (
                  <div className="entry-comment">{item.comment}</div>
                )}
                <div className="entry-meta">
                  <Icon />
                  {entryLabel(item)} · {attribution(item)}
                </div>
              </div>
              <ArrowUpRight />
            </a>
          </div>
        );
      })}
      {shown.length > limit && (
        <button className="secondary show-more" onClick={() => setLimit(limit + 100)}>
          Show older entries
        </button>
      )}
    </div>
  );
}
