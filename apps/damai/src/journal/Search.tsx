import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { ChevronRight, Search as Magnifier, X } from "lucide-react";
import { composingKey } from "../design/platform";
import { d, t } from "../design/tokens.stylex";
import { type Journal, type Head } from "./store";
import {
  type Found,
  type Kind,
  results,
  revisionTime,
  describe,
  recentMatches,
  matchRange,
} from "./stream";
import { Icon } from "./controls";
const s = stylex.create({
  container: {
    backgroundColor: t.canvas,
    display: "flex",
    flexDirection: "column",
    flex: "1 1 0",
    minHeight: 0,
    gap: 6,
    marginInline: "auto",
    width: "100%",
    maxWidth: 724,
  },
  toolbar: {
    display: "flex",
    alignItems: "center",
    gap: 9,
    padding: "3px 8px 3px 13px",
    margin: "6px 14px",
    borderRadius: 15,
    backgroundColor: t.panel,
    color: t.faint,
    flexShrink: 0,
  },
  input: {
    flex: 1,
    minWidth: 0,
    paddingBlock: 8,
    backgroundColor: "transparent",
    color: t.ink,
    outline: "none",
    borderWidth: 0,
    caretColor: t.accent,
    fontSize: 15,
    "@media (pointer:coarse)": { fontSize: 16 },
  },
  results: {
    flex: "1 1 0",
    overflowY: "auto",
    overscrollBehavior: "contain",
    paddingInline: 14,
    paddingBottom: "max(30px,env(safe-area-inset-bottom))",
  },
  item: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 12,
    textAlign: "left",
    padding: "13px 11px",
    borderRadius: 12,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
  },
  col: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    lineHeight: "1.5",
    overflowWrap: "anywhere",
    color: t.ink,
  },
  detail: { display: "block", color: t.faint, fontSize: d.small, marginTop: 5, letterSpacing: 0 },
  muted: { color: t.quiet },
  empty: {
    display: "block",
    padding: 16,
    color: t.faint,
    fontSize: 14,
    textAlign: "center",
    marginInline: "auto",
  },
  strong: { display: "block", fontWeight: 600, marginBottom: 2, letterSpacing: "-.014em" },
  highlight: { color: t.ink, backgroundColor: t.accentSoft, borderRadius: 3 },
  recent: { fontWeight: 520, fontSize: d.small, padding: "10px 11px 1px", color: t.faint },
});
function Match({
  text,
  query,
  highlight,
}: {
  text: string;
  query: string;
  highlight?: Found["highlight"];
}) {
  const range = highlight ?? matchRange(text, query);
  if (!range) return text;
  const [start, end] = range;
  return (
    <>
      {text.slice(0, start)}
      <mark {...stylex.props(s.highlight)}>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}
export function Search({
  db,
  kind,
  jump,
  close,
}: {
  db: Journal;
  kind?: Kind;
  jump: (h: Head) => void;
  close: () => void;
}) {
  const [selected, select] = useState<string>();
  const [query, update] = useState("");
  const [matches, show] = useState<{
    query: string;
    hits: Found[];
    done?: boolean;
    error?: string;
  }>({ query: "", hits: [] });
  const [max, limit] = useState(75);
  const panel = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const cancel = new AbortController();
    async function start() {
      if (!query.trim()) {
        const hits = await recentMatches(db, kind);
        if (!cancel.signal.aborted) show({ query, hits, done: true });
        return;
      }
      const hits: Found[] = [];
      for await (const list of results(db, query, cancel.signal, kind)) {
        if (cancel.signal.aborted) return;
        if (list.length) {
          hits.push(...list);
          if (hits.length > max) {
            show({ query, hits: hits.slice(0, max) });
            return;
          }
          show({ query, hits: hits.slice() });
        }
      }
      if (!cancel.signal.aborted) show({ query, hits, done: true });
    }
    void start().catch((e) => {
      if (!cancel.signal.aborted) show({ query, hits: [], error: describe(e) });
    });
    return () => cancel.abort();
  }, [query, kind, max, db]);
  const current = matches.query === query;
  return (
    <section
      role="search"
      aria-label="Search Journal"
      {...stylex.props(s.container)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
        if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
        e.preventDefault();
        const items = Array.from(panel.current!.querySelectorAll("button"));
        const i = items.findIndex((el) => el === document.activeElement);
        if (i < 1 && e.key === "ArrowUp") input.current?.focus();
        else items[i + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
      }}
    >
      <div {...stylex.props(s.toolbar)}>
        <Magnifier size={17} />
        <input
          ref={input}
          autoFocus
          aria-label="Search journal entries"
          placeholder="Search Journal"
          autoComplete="off"
          value={query}
          {...stylex.props(s.input)}
          onChange={(e) => {
            select(undefined);
            update(e.currentTarget.value);
            limit(75);
            if (panel.current) panel.current.scrollTop = 0;
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              current &&
              matches.hits.length &&
              !composingKey(e.nativeEvent)
            ) {
              select(matches.hits[0].head.event.message);
              jump(matches.hits[0].head);
            }
          }}
        />
        <Icon label="Close search" glyph={X} onClick={close} />
      </div>
      <div ref={panel} {...stylex.props(s.results)}>
        {current && !query.trim() && matches.hits.length > 0 && (
          <div {...stylex.props(s.recent)}>Recent entries</div>
        )}
        {current &&
          matches.hits.map(({ head, excerpt: detail, highlight }) => (
            <button
              key={head.event.message}
              {...stylex.props(s.item)}
              data-search-hit={selected === head.event.message}
              onClick={() => {
                select(head.event.message);
                jump(head);
              }}
            >
              <span {...stylex.props(s.col)}>
                {head.event.body.kind === "document" && (
                  <span {...stylex.props(s.strong)}>
                    <Match text={head.event.body.title} query={query} />
                  </span>
                )}
                <Match
                  text={detail || (head.event.body.kind === "voice" ? "Voice message" : "")}
                  highlight={highlight}
                  query={query}
                />
                <span {...stylex.props(s.detail)}>{revisionTime(head.event)}</span>
              </span>
              <ChevronRight size={16} {...stylex.props(s.muted)} />
            </button>
          ))}
        {current && matches.error && (
          <div role="alert" {...stylex.props(s.empty)}>
            {matches.error}
          </div>
        )}
        {current && matches.done && !matches.hits.length && (
          <div role="status" {...stylex.props(s.empty)}>
            {query.trim() ? "No matching entries" : "No entries yet"}
          </div>
        )}
        {current && !matches.done && matches.hits.length >= max && (
          <button {...stylex.props(s.empty)} onClick={() => limit(max + 75)}>
            More results
          </button>
        )}
      </div>
    </section>
  );
}
