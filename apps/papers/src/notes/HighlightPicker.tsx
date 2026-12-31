import { useMemo, useState } from "react";
import { Highlighter } from "lucide-react";
import { AreaPreview } from "../AreaPreview";
import { useIndex, usePapers } from "../context";
import { entryLabel, contentOf, excerpt } from "../Marginalia";
import { ink, dateLabel, type Mark } from "../model";
import { Picker } from "../Quick";

const groups = ["All", "Passages", "Areas"] as const;
type Group = (typeof groups)[number];
const chunk = 50;

// Keep the matching word in view when the excerpt is several lines long.
function snippet(text: string, words: string[]) {
  const source = text.toLowerCase();
  for (const word of words) {
    const i = source.indexOf(word);
    if (!word || i < 0) continue;
    const start = i > 28 ? Math.max(i - 24, source.lastIndexOf(" ", i - 12) + 1) : 0;
    return (
      <>
        {start > 0 && "…"}
        {text.slice(start, i)}
        <mark>{text.slice(i, i + word.length)}</mark>
        {text.slice(i + word.length, i + word.length + 240)}
      </>
    );
  }
  return text.slice(0, 280);
}

// Search every saved passage from the writing surface, with the current
// paper first. Generate only the visible results' preview elements.
export function HighlightPicker({
  paperId,
  choose,
  close,
}: {
  paperId: string;
  choose: (mark: Mark) => void;
  close: () => void;
}) {
  const { data } = usePapers();
  const ix = useIndex();
  const [query, type] = useState("");
  const [group, filter] = useState<Group>("All");
  const [limit, show] = useState(chunk);
  const candidates = useMemo(() => {
    const result = [];
    const ids = new Set(data.editions.filter((e) => e.pdf).map((e) => e.id));
    for (const mark of data.marks) {
      const parent = ix.papers.get(mark.paperId);
      if (
        !parent ||
        !(
          mark.quote ||
          (mark.kind === "area" && mark.anchors[0]?.rects.length && ids.has(mark.editionId))
        )
      )
        continue;
      const label = entryLabel(mark);
      const search = [
        label,
        mark.anchors[0]?.page,
        parent.title,
        parent.coverTitle,
        ...parent.authors,
        contentOf(mark),
      ]
        .join(" ")
        .toLocaleLowerCase();
      result.push({ mark, label, title: parent.title, search });
    }
    return result.sort(
      (a, b) =>
        Number(b.mark.paperId === paperId) - Number(a.mark.paperId === paperId) ||
        b.mark.createdAt - a.mark.createdAt,
    );
  }, [data.editions, data.marks, ix.papers, paperId]);
  const words = query.trim().toLocaleLowerCase().split(/\s+/);
  const matches = candidates.filter(
    (row) =>
      (group === "All" || (group === "Areas") === (row.mark.kind === "area")) &&
      words.every((word) => row.search.includes(word)),
  );
  return (
    <Picker
      title="Insert from highlights"
      kind="highlights"
      label="Search highlights"
      placeholder="Passage, paper, comment or page"
      query={query}
      type={(value) => {
        type(value);
        show(chunk);
      }}
      close={close}
      filters={{
        label: "Filter highlights",
        choices: candidates.some(({ mark }) => mark.kind === "area") ? groups : [],
        current: group,
        total: matches.length,
        change: (name) => {
          filter(name);
          show(chunk);
        },
      }}
      more={matches.length > limit ? () => show(limit + chunk) : undefined}
      empty="No matching highlights or areas."
      list={matches.slice(0, limit).map(({ mark, title, label }) => {
        const area = mark.kind === "area" && !mark.comment.trim() && !mark.quote.trim();
        const text = (area ? title : excerpt(mark)).replace(/\s+/g, " ");
        return {
          key: mark.id,
          title: text,
          preview: <span className="picked-text">{snippet(text, words)}</span>,
          detail: label + " · " + (area ? dateLabel(mark.createdAt) : title),
          icon:
            mark.kind === "area" ? (
              <div className="picked-area">
                <AreaPreview item={mark} />
              </div>
            ) : (
              <Highlighter
                aria-hidden="true"
                style={{ color: "color-mix(in srgb, " + ink(mark.color) + " 55%, var(--text))" }}
              />
            ),
          choose: () => choose(mark),
        };
      })}
    />
  );
}
