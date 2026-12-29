import {
  SearchIndex,
  shouldWaitForMore,
  type SearchHit,
} from "@workbench/search";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useAboveKeyboard } from "../surface";
import { capturePlace, restorePlace, type Position } from "../place";
import { passages, rangeAt } from "./articleText";
import { useQuery } from "./useShelfSearch";

export type Jump = {
  keyboard: boolean;
  query: string;
  sensitive: boolean;
  partial?: boolean;
  hit: SearchHit;
};

export function MatchCase({
  active,
  toggle,
}: {
  active: boolean;
  toggle: () => void;
}) {
  return (
    <button
      type="button"
      className="match-case"
      title="Match case"
      aria-label="Match case"
      aria-pressed={active}
      onMouseDown={(event) => event.preventDefault()}
      onClick={toggle}
    >
      Aa
    </button>
  );
}

export function Excerpt({ hit }: { hit: SearchHit }) {
  const { snippet, snippetStart } = hit;
  const pieces = [];
  let at = 0;
  for (const { start, end } of hit.ranges) {
    if (end - snippetStart <= at) continue;
    const left = Math.max(start - snippetStart, at);
    pieces.push(
      snippet.slice(at, left),
      <mark key={left}>{snippet.slice(left, end - snippetStart)}</mark>,
    );
    at = end - snippetStart;
  }
  return (
    <span className="find-excerpt">
      {snippetStart > 0 ? "… " : ""}
      {pieces}
      {snippet.slice(at)}
      {/[.!?…”]$/u.test(snippet) ? "" : "…"}
    </span>
  );
}

function indexProse(root: HTMLElement) {
  const parts = passages(root);
  const index = new SearchIndex([{ id: "open", passages: parts }]);
  function range(hit: SearchHit, span: Pick<SearchHit, "start" | "end"> = hit) {
    return rangeAt(parts[Number(hit.passageId)]!.nodes, span.start, span.end);
  }
  return { index, range };
}

export function ArticleFind({
  prose,
  jump,
  close,
  previous,
}: {
  previous: RefObject<Position | null>;
  prose: RefObject<HTMLDivElement | null>;
  jump?: Jump;
  close: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  const { draft, query, edit, submit } = useQuery(jump?.query);
  const [sensitive, toggle] = useState(jump?.sensitive ?? false);
  const [cursor, select] = useState<number>();
  const [page, setPage] = useState<ReturnType<typeof indexProse>>();
  useAboveKeyboard(bar, true);
  useImperativeHandle(previous, capturePlace, []);
  useLayoutEffect(() => {
    if (!prose.current) return;
    const root = prose.current;
    const frame = requestAnimationFrame(() => setPage(indexProse(root)));
    if (!jump || jump.keyboard) input.current?.focus({ preventScroll: true });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [prose, jump]);
  const matches = useMemo(() => {
    if (!page || !query) return [];
    const mode =
      (jump?.query === query && !jump.partial) || /["“”]/.test(query)
        ? "words"
        : "substring";
    return (
      page.index.search(query, {
        order: "source",
        mode,
        caseSensitive: sensitive,
        perDocument: Infinity,
      }).groups[0]?.hits ?? []
    );
  }, [page, query, sensitive, jump]);
  const index =
    cursor ??
    (jump
      ? Math.max(
          0,
          matches.findIndex(
            (h) =>
              h.passageId === jump.hit.passageId && h.start === jump.hit.start,
          ),
        )
      : 0);
  const active = matches[index];
  const step = (by: number) => {
    if (matches.length) select((index + by + matches.length) % matches.length);
  };
  useLayoutEffect(() => {
    if (!page || !("highlights" in CSS)) return;
    const marks = new Highlight();
    const seen = new Set<string>();
    for (const hit of matches)
      for (const span of hit.ranges) {
        const key = hit.passageId + ":" + span.start + ":" + span.end;
        if (seen.has(key)) continue;
        seen.add(key);
        const range = page.range(hit, span);
        if (range) marks.add(range);
      }
    CSS.highlights.set("article-hits", marks);
    return () => {
      CSS.highlights.delete("article-hits");
    };
  }, [matches, page]);
  useLayoutEffect(() => {
    if (!active || !page) return;
    const range = page.range(active);
    if (!range) return;
    if ("highlights" in CSS) {
      const current = new Highlight(range);
      current.priority = 2;
      CSS.highlights.set("article-current", current);
    }
    const reveal = () => {
      const viewport = window.visualViewport;
      const box = range.getBoundingClientRect();
      window.scrollBy({
        top:
          box.top +
          box.height / 2 -
          (viewport?.offsetTop ?? 0) -
          (viewport?.height ?? innerHeight) * 0.47,
        behavior: "instant",
      });
    };
    reveal();
    window.visualViewport?.addEventListener("resize", reveal);
    return () => {
      window.visualViewport?.removeEventListener("resize", reveal);
      CSS.highlights?.delete("article-current");
    };
  }, [active, page]);
  function dismiss() {
    const place = previous.current;
    if (place) restorePlace(place.progress, place);
    close();
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector("dialog[open],.study-menu,.passage-bar")
      )
        return;
      if (e.key === "Escape") dismiss();
      else if ((e.metaKey || e.ctrlKey) && e.key === "g")
        step(e.shiftKey ? -1 : 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <div className="article-find" role="search" ref={bar}>
      <div className="find-box">
        <input
          ref={input}
          type="search"
          aria-label="Find in article"
          placeholder="Find in article"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(e) => {
            edit(e.target.value);
            if (
              !shouldWaitForMore(e.target.value) &&
              e.target.value.trim() !== query
            )
              select(undefined);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && query !== draft.trim()) {
              submit();
              select(0);
            } else if (
              e.key === "Enter" ||
              e.key === "ArrowDown" ||
              e.key === "ArrowUp"
            )
              step(e.shiftKey || e.key === "ArrowUp" ? -1 : 1);
            else return;
            e.preventDefault();
          }}
        />
        <MatchCase
          active={sensitive}
          toggle={() => {
            toggle(!sensitive);
            select(undefined);
          }}
        />
      </div>
      <span role="status">
        {query && page
          ? matches.length
            ? index + 1 + " / " + matches.length
            : "No matches"
          : ""}
      </span>
      <button
        type="button"
        aria-label="Previous match"
        onMouseDown={(e) => e.preventDefault()}
        disabled={!active}
        onClick={() => step(-1)}
      >
        <ChevronUp size={18} />
      </button>
      <button
        type="button"
        aria-label="Next match"
        onMouseDown={(e) => e.preventDefault()}
        disabled={!active}
        onClick={() => step(1)}
      >
        <ChevronDown size={18} />
      </button>
      <button type="button" aria-label="Close find" onClick={dismiss}>
        <X size={17} />
      </button>
    </div>
  );
}
