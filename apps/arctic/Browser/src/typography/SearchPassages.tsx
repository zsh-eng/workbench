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
    const positions = new Map<string, number>();
    for (const item of [...annotations].sort(
      (a, b) => (a.quote?.start ?? Infinity) - (b.quote?.start ?? Infinity),
    )) {
      if (item.quote) positions.set(item.id, item.quote.start);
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
    return {
      positions,
      engine: new SearchIndex(
        Array.from(groups, ([id, passages]) => ({ id, passages })),
      ),
    };
  }, [enabled, annotations, articles]);
  return useMemo(() => {
    const matches = index?.engine.search(query, {
      order: "passage",
      caseSensitive: sensitive,
      limit: articles.length,
      distinctPassages: true,
      perDocument: PREVIEWS,
      expanded,
    });
    for (const group of matches?.groups ?? [])
      for (const hit of group.hits) {
        hit.position = index?.positions.get(hit.passageId.slice(1));
      }
    return new Map(matches?.groups.map((g) => [g.id, g]));
  }, [index, query, sensitive, articles.length, expanded]);
}

export function orderedPassages(prose?: SearchGroup, notes?: SearchGroup) {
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
  const visible = [...hits, ...other].sort(
    (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity),
  );
  return {
    visible,
    highlights,
    more:
      hits.length < (prose?.passageCount ?? 0) ||
      marks.length < (notes?.passageCount ?? 0),
  };
}

export function SearchPassages({
  prose,
  notes,
  limit,
  resize,
  jump,
}: {
  prose?: SearchGroup;
  notes?: SearchGroup;
  limit: number;
  resize: (limit: number) => void;
  jump: (hit: SearchHit, keyboard: boolean) => void;
}) {
  const { visible, highlights, more: pending } = orderedPassages(prose, notes);
  const more = pending || visible.length > limit;
  return (
    <div className="shelf-passages">
      {visible.slice(0, limit).map((hit) => {
        const annotation = /^[hn]/.test(hit.passageId);
        return (
          <button
            key={hit.passageId}
            onClick={(event) => jump(hit, event.detail === 0)}
          >
            {(annotation || highlights.has(hit)) && (
              <span>
                {hit.passageId.startsWith("n") ? "Note" : "Highlight"}
              </span>
            )}
            <Excerpt hit={hit} />
          </button>
        );
      })}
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
