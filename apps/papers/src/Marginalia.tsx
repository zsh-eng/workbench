import { memo, type ReactNode, useMemo, useState, useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  Highlighter,
  Image,
  MessageSquareText,
  NotebookPen,
} from "lucide-react";
import { routeTo, usePapers, type Index, type Marginalia } from "./context";
import { dateLabel, ink, type Paper } from "./model";
import { SelectMenu } from "./ui";
import { Drafts } from "./notes/drafts";
import { AreaPreview } from "./AreaPreview";

export const kinds = [
  ["all", "All entries"],
  ["quotes", "Highlights"],
  ["notes", "Notes"],
  ["comments", "With comments"],
  ["areas", "Areas"],
] as const;
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
type Kind = (typeof kinds)[number][0];
export const contentOf = (item: Marginalia) =>
  "body" in item
    ? [item.body, ...(item.tags ?? [])].join(" ")
    : [item.quote, item.comment, ...item.tags].join(" ");
function authorOf(item: Marginalia) {
  return (
    item.origin?.author ||
    (item.origin?.external ? "External annotation" : (item.origin?.app ?? "You"))
  );
}
export function attribution(item: Marginalia) {
  return [authorOf(item), dateLabel(item.createdAt)].join(" · ");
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
// Only unwrap the linked blocks from insertQuote. A leading > can be a comparison.
function summaryQuotes(text: string) {
  return text.replace(
    /(^|\r?\n\r?\n)((?:> [^\r\n]*\r?\n)+)>\r?\n> \[([^\r\n]+)\]\(#\/paper\/[^?\s]+\?mark=\S+\)(?=\r?\n|$)/g,
    (_, gap: string, quote: string, label: string) =>
      gap +
      (quote.replace(/^> /gm, "").trim() + " · " + label).replace(
        /\\([\\\x60*_{}[\]()<>#!|~$])/g,
        "$1",
      ),
  );
}
export function excerpt(item: Marginalia, mode?: "collapsed") {
  if ("body" in item) {
    let text = noteText(item);
    if (item.origin?.app === "Papers" || item.markdown) {
      text = text
        .replace(/^\x60{3}[^\n]*$/gm, "")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/^\s*[-*]\s+/gm, " • ");
      if (mode === "collapsed" && item.markdown) text = summaryQuotes(text);
      text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    }
    return text.trim() || "Empty note";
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
function searchIndex(papers: Index["papers"]) {
  const cache = new WeakMap<Marginalia, string>();
  return (item: Marginalia) => {
    let text = cache.get(item);
    if (text === undefined) {
      const p = papers.get(item.paperId)!;
      text = [p.title, p.shortTitle, p.coverTitle, ...p.authors, contentOf(item), attribution(item)]
        .join(" ")
        .toLocaleLowerCase();
      cache.set(item, text);
    }
    return text;
  };
}

// Keep a hit in view when only a single line of context fits.
function matchContext(value: string, words: string[], full = false) {
  if (!words.length) return value;
  const text = value.toLocaleLowerCase();
  let pos = Infinity;
  let length = 0;
  for (const word of words) {
    const start = text.indexOf(word);
    if (start >= 0 && start < pos) {
      pos = start;
      length = word.length;
    }
  }
  if (!length) return value;
  let from = !full && pos > 36 ? pos - 22 : 0;
  if (from > 0) {
    const boundary = value.lastIndexOf(" ", from);
    if (boundary >= from - 9 && boundary >= 0) from = boundary + 1;
    else if (/[\uDC00-\uDFFF]/.test(value[from])) from--;
  }
  return (
    <>
      {from > 0 ? "…" : null}
      {value.slice(from, pos)}
      <mark>{value.slice(pos, pos + length)}</mark>
      {value.slice(pos + length)}
    </>
  );
}

export function Margins({ query, ix, search }: { query: string; ix: Index; search: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<"date" | "paper">("date");
  const [reverse, setReverse] = useState(false);
  function order(next: typeof sort) {
    setSort(next);
    setReverse(sort === next ? !reverse : false);
    reset();
  }
  function reset() {
    setLimit(50);
    root.current?.closest(".library")?.scrollTo(0, 0);
  }
  const words = useMemo(
    () => query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),
    [query],
  );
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
  const entries = useMemo(
    () => [...data.notes, ...data.marks].sort((a, b) => b.createdAt - a.createdAt),
    [data.notes, data.marks],
  );
  const index = useMemo(() => searchIndex(ix.papers), [ix.papers]);
  const shown = useMemo(() => {
    const found = entries.filter((item) => {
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
      if (!words.length) return true;
      const text = index(item);
      return words.every((w) => text.includes(w));
    });
    if (sort === "paper") {
      found.sort((a, b) => {
        const title = names.compare(
          ix.papers.get(a.paperId)!.title,
          ix.papers.get(b.paperId)!.title,
        );
        return (
          (reverse ? -title : title) || pageNumber(a) - pageNumber(b) || b.createdAt - a.createdAt
        );
      });
    } else if (reverse) found.reverse();
    return found;
  }, [words, kind, index, ix.papers, entries, year, sort, reverse]);
  const Order = (sort === "date") === reverse ? ArrowUp : ArrowDown;
  return (
    <div className="history" ref={root}>
      {!query && <Drafts notes={data.notes} write={(_, draft) => show({ type: "write", draft })} />}
      <div className="history-bar">
        {search}
        <span className="matched-count" aria-live="polite">
          {shown.length.toLocaleString()} {shown.length === 1 ? "entry" : "entries"}
        </span>
        {years.length > 2 && (
          <SelectMenu
            label="Year of entry"
            options={years}
            value={year}
            onChange={(y) => {
              reset();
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
            reset();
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
      {shown.length > 0 && (
        <div className="history-head">
          <span>Passage</span>
          <button
            className="order-paper"
            aria-pressed={sort === "paper"}
            onClick={() => order("paper")}
            title="Sort by paper and page"
          >
            Paper{sort === "paper" && <Order />}
          </button>
          <span className="entry-page">Page</span>
          <span className="entry-author">Source</span>
          <button
            aria-pressed={sort === "date"}
            onClick={() => order("date")}
            title={sort === "date" && !reverse ? "Oldest first" : "Newest first"}
          >
            Date{sort === "date" && <Order />}
          </button>
        </div>
      )}
      {shown.slice(0, limit).map((item) => (
        <HistoryEntry
          key={("body" in item ? "n" : "h") + item.id}
          item={item}
          paper={ix.papers.get(item.paperId)!}
          words={words}
        />
      ))}
      {shown.length > limit && (
        <button className="secondary show-more" onClick={() => setLimit(limit + 100)}>
          Show more entries
        </button>
      )}
    </div>
  );
}

function pageNumber(item: Marginalia) {
  return ("anchors" in item && item.anchors[0]?.page) || Number.MAX_SAFE_INTEGER;
}

const HistoryEntry = memo(function HistoryEntry({
  item,
  paper: p,
  words,
}: {
  item: Marginalia;
  paper: Paper;
  words: string[];
}) {
  const [preview, setPreview] = useState(false);

  const area = "quote" in item && item.kind === "area";
  const Icon =
    "body" in item
      ? NotebookPen
      : area
        ? Image
        : item.kind === "note"
          ? MessageSquareText
          : undefined;
  const page = "anchors" in item ? item.pageLabel || item.anchors[0]?.page : null;
  const comment = "quote" in item && (item.quote || area) && item.comment;
  return (
    <a
      className="history-entry"
      data-preview={preview || undefined}
      aria-keyshortcuts="Space"
      onKeyDown={(e) => {
        if (e.key === " " && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          if (!e.repeat) setPreview(!preview);
        }
        if (e.key === "Escape" && preview) {
          e.preventDefault();
          setPreview(false);
        }
      }}
      onBlur={() => setPreview(false)}
      href={routeTo(p.id, item)}
    >
      <div className="entry-text">
        <span className="entry-type" aria-label={entryLabel(item)} title={entryLabel(item)}>
          {Icon ? <Icon /> : "color" in item && <i style={{ background: ink(item.color) }} />}
        </span>
        {area && <AreaPreview item={item} />}
        <div className="entry-lines">
          <div className="entry-excerpt">{matchContext(excerpt(item), words, preview)}</div>
          {comment && <div className="entry-comment">{matchContext(comment, words, preview)}</div>}
        </div>
      </div>
      <span className="entry-paper" title={p.title}>
        {matchContext(p.title, words, preview)}
      </span>
      <span className="entry-page">{page || "–"}</span>
      <span
        className="entry-author"
        title={[authorOf(item), item.origin?.app]
          .filter((a, i, l) => a && l.indexOf(a) === i)
          .join(" · ")}
      >
        {item.origin?.external ? authorOf(item) : (item.origin?.app ?? "You")}
      </span>
      <time className="entry-date">{dateLabel(item.createdAt)}</time>
    </a>
  );
});
