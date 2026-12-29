import {
  SearchIndex,
  type SearchGroup,
  type SearchHit,
  type SearchPassage,
} from "@workbench/search";
import { useMemo } from "react";
import type { Annotation } from "../annotations";
import { Excerpt } from "./ArticleFind";
import { PREVIEWS } from "./useShelfSearch";

// A note can exist without a downloaded article. Use the notebook's route
// for each match, including notes attached to highlighted text.
export function useAnnotationSearch(
  annotations: Annotation[],
  articles: { url: string; id: string }[],
  query: string,
  sensitive: boolean,
  expanded: ReadonlyMap<string, number>,
) {
  const enabled = !!query && !!annotations.length;
  const index = useMemo(() => {
    if (!enabled) return;
    const ids = new Map(articles.map((a) => [a.url, a.id]));
    const groups = new Map<string, SearchPassage[]>();
    for (const item of annotations) {
      const id = ids.get(item.articleURL);
      if (!id) continue;
      const group = groups.get(id) ?? [];
      if (item.quote && item.isHighlighted)
        group.push({ id: "h" + item.id, text: item.quote.exact });
      if (item.note)
        group.push({
          id: "n" + (item.quote ? item.id : "note:" + item.id),
          text: item.note,
        });
      groups.set(id, group);
    }
    return new SearchIndex(
      Array.from(groups, ([id, passages]) => ({ id, passages })),
    );
  }, [enabled, annotations, articles]);
  return useMemo(() => {
    const matches = index?.search(query, {
      caseSensitive: sensitive,
      limit: articles.length,
      distinctPassages: true,
      perDocument: PREVIEWS,
      expanded,
    });
    return new Map(matches?.groups.map((g) => [g.id, g]));
  }, [index, query, sensitive, articles.length, expanded]);
}

export function SearchPassages({
  prose,
  notes,
  limit,
  resize,
  jump,
  reveal,
}: {
  prose?: SearchGroup;
  notes?: SearchGroup;
  limit: number;
  resize: (limit: number) => void;
  jump: (hit: SearchHit, keyboard: boolean) => void;
  reveal: (id: string) => void;
}) {
  const hits = prose?.hits ?? [];
  const marks = notes?.hits ?? [];
  const highlights = new Set<SearchHit>();
  const other = marks.filter((mark) => {
    if (!mark.passageId.startsWith("h")) return true;
    // A short quote can occur in several paragraphs. Keep its direct
    // notebook jump unless a single passage can account for the quote.
    if (hits.length !== prose?.passageCount) return true;
    const matches = hits.filter((hit) => hit.snippet.includes(mark.snippet));
    if (matches.length !== 1) return true;
    highlights.add(matches[0]!);
    return false;
  });
  const shown = hits.slice(0, Math.max(limit - (other.length ? 1 : 0), 1));
  const rest = other.slice(0, limit - shown.length);
  const more =
    shown.length < (prose?.passageCount ?? 0) ||
    rest.length < other.length ||
    marks.length < (notes?.passageCount ?? 0);
  return (
    <div className="shelf-passages">
      {shown.map((hit) => (
        <button
          key={hit.passageId}
          onClick={(event) => jump(hit, event.detail === 0)}
        >
          {highlights.has(hit) && <span>Highlight</span>}
          <Excerpt hit={hit} />
        </button>
      ))}
      {rest.map((hit) => (
        <button
          key={hit.passageId}
          onClick={() => reveal(hit.passageId.slice(1))}
        >
          <span>{hit.passageId.startsWith("h") ? "Highlight" : "Note"}</span>
          <Excerpt hit={hit} />
        </button>
      ))}
      {(more || limit > PREVIEWS) && (
        <button
          className="passage-more"
          aria-expanded={limit > PREVIEWS}
          onClick={() => resize(more ? limit + 6 : PREVIEWS)}
        >
          {more ? "Show more passages" : "Show fewer passages"}
        </button>
      )}
    </div>
  );
}
