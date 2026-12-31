import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { ArrowLeft, ListFilter, X } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { Icon, ui } from "../design/ui";
import type { SearchHit } from "../search/types";
import { directory, displayName } from "../vault/records";
import type { Controller } from "./controller";
import type { State } from "./workspace";

const s = stylex.create({
  panel: { display: "flex", flexDirection: "column", minHeight: 0, flex: 1 },
  bar: { gap: 5, marginInline: 11, flexShrink: 0 },
  well: {
    flex: 1,
    minWidth: 0,
    height: 32,
    borderRadius: d.m,
    backgroundColor: t.canvas,
    boxShadow: "inset 0 0 0 1px var(--border)",
    ":focus-within": { boxShadow: "inset 0 0 0 1.5px var(--ring)" },
    paddingInlineEnd: 3,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: "100%",
    fontSize: d.ui,
    color: t.ink,
    outlineStyle: "none",
    paddingInline: 9,
    userSelect: "text",
    WebkitUserSelect: "text",
  },
  summary: {
    justifyContent: "space-between",
    height: 36,
    flexShrink: 0,
    paddingInlineStart: 18,
    paddingInlineEnd: 11,
    color: t.faint,
    fontSize: d.small,
    fontWeight: 510,
  },
  scroll: {
    minHeight: 0,
    padding: "0 9px 12px",
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
  },
  filter: { justifyContent: "space-between", fontSize: d.ui, color: t.muted },
  token: { fontFamily: d.mono, fontSize: d.small, color: t.faint },
  item: {
    width: "100%",
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    textAlign: "start",
    padding: "8px 9px",
    gap: 3,
    borderRadius: d.m,
    color: t.muted,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
  },
  chosen: { backgroundColor: { default: t.chosen, ":hover": t.chosen } },
  heading: { gap: 7, justifyContent: "space-between", minWidth: 0 },
  title: { color: t.ink, fontSize: d.ui, fontWeight: 560, letterSpacing: "-.013em" },
  detail: { color: t.faint, fontSize: d.small, fontVariantNumeric: "tabular-nums" },
  line: { flexShrink: 0 },
  excerpt: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 3,
    overflow: "hidden",
    overflowWrap: "anywhere",
    fontSize: "12.5px",
    lineHeight: 1.44,
  },
  mark: { color: t.ink, backgroundColor: t.hit, borderRadius: 2 },
});

const filters = [
  ["Exact phrase", '""'],
  ["Folder or path", "path:"],
  ["File name", "file:"],
  ["Tag", "tag:"],
  ["Note text", "body:"],
  ["Title or alias", "title:"],
  ["Extension", "ext:"],
  ["Exclude", "-"],
] as const;

// Keep the hit in view even on a narrow rail. Trim only the preceding
// context, leaving the worker’s UTF-16 ranges intact for display and seek.
function excerpt({ snippet, highlights }: SearchHit) {
  const first = highlights[0];
  if (!first) return snippet;
  const before = snippet.slice(0, first.from);
  const line = before
    .slice(before.lastIndexOf("\n") + 1)
    .replace(/^\s*(?:#{1,6}|>|[-*+](?:\s+\[[ xX]\])?|\d+[.)])\s+/, "")
    .trimStart();
  const short = Array.from(line).slice(-18).join("");
  const nodes: ReactNode[] = [short === line ? line : "…" + short.replace(/^\S+\s+(?=\S)/, "")];
  const newline = snippet.indexOf("\n", first.to);
  const end = newline === -1 ? snippet.length : newline;
  let cursor = first.from;
  for (const { from, to } of highlights) {
    if (from >= end) break;
    if (from < cursor) continue;
    nodes.push(
      snippet.slice(cursor, from),
      <mark key={from} {...stylex.props(s.mark)}>
        {snippet.slice(from, to)}
      </mark>,
    );
    cursor = to;
  }
  nodes.push(snippet.slice(cursor, end));
  return nodes;
}

const Result = memo(function Result({
  hit,
  active,
  id,
  open,
}: {
  hit: SearchHit;
  active: boolean;
  id: string;
  open: (hit: SearchHit, beside: boolean) => void;
}) {
  const body = hit.to > hit.from;
  const path = directory(hit.path);
  return (
    <button
      id={id}
      {...stylex.props(s.item, active && s.chosen)}
      type="button"
      role="option"
      aria-selected={active}
      title={hit.path}
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => open(hit, e.metaKey || e.ctrlKey || e.altKey)}
    >
      <span {...stylex.props(ui.row, s.heading)}>
        <span dir="auto" {...stylex.props(ui.truncate, s.title)}>
          {displayName(hit.path)}
        </span>
        {body && <span {...stylex.props(s.detail, s.line)}>L{hit.line}</span>}
      </span>
      {body && path && <span {...stylex.props(ui.truncate, s.detail)}>{path}</span>}
      <span dir="auto" {...stylex.props(s.excerpt)}>
        {excerpt(hit)}
      </span>
    </button>
  );
});

type Results = { query: string; revision: number; hits: SearchHit[]; failed?: boolean };
const limit = 200;
export function VaultSearch({ c, state }: { c: Controller; state: State }) {
  const { w } = c;
  const [{ query, selected }, setDraft] = useState(w.searchDraft);
  const [expanded, expand] = useState(false);
  const [results, show] = useState<Results>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const queued = useRef<{ beside: boolean; id?: string } | undefined>(undefined);
  const caret = useRef<number | undefined>(undefined);
  const id = useId();
  const { revision, vaultSearch } = state;
  const parked = !!state.layer || !!state.drawer || !!state.journal;
  const empty = !query.trim();
  const matches = results?.query === query ? results : undefined;
  const waiting = !empty && matches?.revision !== revision;
  const refresh = waiting && !!matches;
  const hits = matches?.hits ?? [];
  const active = Math.max(
    0,
    hits.findIndex((h) => h.id === selected),
  );
  const current = hits[active];
  const activeId = current?.id;

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [vaultSearch]);
  useEffect(() => {
    if (!waiting || parked) return;
    let live = true;
    let pending = false;
    const search = () => {
      pending = true;
      void w.index.search(query, { mode: "search", limit }, "sidebar").then(
        (hits) => {
          pending = false;
          if (live) show({ query, revision, hits });
        },
        (error) => {
          pending = false;
          if (!live) return;
          show({ query, revision, hits: [], failed: true });
          w.error(error);
        },
      );
    };
    // Query typing is immediate. Coalesce background refreshes while editing a note.
    const timer = refresh ? window.setTimeout(search, 100) : undefined;
    if (!refresh) search();
    return () => {
      live = false;
      clearTimeout(timer);
      if (pending) w.index.cancel("sidebar");
    };
  }, [w, waiting, parked, query, revision, refresh]);

  function change(value: string) {
    queued.current = undefined;
    setDraft(w.rememberSearch(value));
    expand(false);
    if (!value.trim()) show(undefined);
  }
  const choose = useCallback(
    (hit: SearchHit, beside: boolean) => {
      if (waiting || parked || w.indexedRevision !== revision) return;
      setDraft(w.rememberSearch(query, hit.id));
      c.openHit(hit, beside);
    },
    [c, parked, query, revision, waiting, w],
  );
  const accept = useEffectEvent(() => {
    const request = queued.current;
    queued.current = undefined;
    if (!request || document.activeElement !== input.current) return;
    // Refreshing can remove the selected file. Never open its neighbor instead.
    const hit = request.id ? hits.find((row) => row.id === request.id) : current;
    if (hit) choose(hit, request.beside);
  });
  useLayoutEffect(() => {
    if (!waiting) accept();
  }, [waiting]);
  useLayoutEffect(() => {
    if (!parked && !expanded)
      list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active, activeId, expanded, parked, query]);
  useLayoutEffect(() => {
    const pos = caret.current;
    if (pos === undefined) return;
    caret.current = undefined;
    input.current?.setSelectionRange(pos, pos);
  }, [query]);

  function keydown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    const k = e.key;
    if (k === "Enter") {
      e.preventDefault();
      if (expanded) {
        expand(false);
        return;
      }
      const beside = e.ctrlKey || e.metaKey || e.altKey;
      if (waiting) queued.current = { beside, id: current?.id };
      else if (current) choose(current, beside);
      return;
    }
    const n = hits.length;
    if (!n) return;
    let index: number;
    if (k === "ArrowDown" || (e.ctrlKey && k === "n")) index = (active + 1) % n;
    else if (k === "ArrowUp" || (e.ctrlKey && k === "p")) index = (active + n - 1) % n;
    else if (k === "PageDown") index = Math.min(n - 1, active + 6);
    else if (k === "PageUp") index = Math.max(0, active - 6);
    else return;
    e.preventDefault();
    expand(false);
    setDraft(w.rememberSearch(query, hits[index]!.id));
  }

  const status = empty
    ? "Search filters"
    : waiting
      ? "Searching…"
      : matches?.failed
        ? "Search unavailable"
        : !hits.length
          ? "No matches"
          : (hits.length === limit ? "Top " : "") +
            hits.length +
            (hits.length === 1 ? " file" : " files");
  return (
    <section
      role="search"
      aria-label="Vault"
      data-vault-search=""
      aria-hidden={parked}
      {...stylex.props(s.panel)}
    >
      <div {...stylex.props(ui.row, s.bar)}>
        <Icon label="Close vault search" icon={ArrowLeft} onClick={c.closeVaultSearch} />
        <div {...stylex.props(ui.row, s.well)}>
          <input
            ref={input}
            role="combobox"
            aria-label="Search vault"
            aria-controls={!empty && !expanded ? id : undefined}
            aria-expanded={!empty && !expanded}
            aria-activedescendant={current && !expanded ? id + "-" + active : undefined}
            {...stylex.props(s.input)}
            value={query}
            placeholder="Search vault"
            onChange={(e) => change(e.currentTarget.value)}
            onKeyDown={keydown}
            onBlur={() => {
              queued.current = undefined;
            }}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {!empty && (
            <Icon
              label="Clear search"
              icon={X}
              size={14}
              onClick={() => {
                change("");
                input.current?.focus();
              }}
            />
          )}
        </div>
      </div>
      <div {...stylex.props(ui.row, s.summary)}>
        <span role="status">{status}</span>
        {!empty && (
          <Icon
            icon={ListFilter}
            size={15}
            label="Search filters"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          />
        )}
      </div>
      {empty || expanded ? (
        <div {...stylex.props(s.scroll)} role="group" aria-label="Search filters">
          {filters.map(([label, token]) => (
            <button
              type="button"
              key={token}
              {...stylex.props(ui.listItem, s.filter)}
              onClick={() => {
                const value = (empty ? "" : query.trimEnd() + " ") + token;
                caret.current = value.length - Number(token === '""');
                change(value);
                input.current?.focus();
              }}
            >
              {label}
              <span {...stylex.props(s.token)}>{token}</span>
            </button>
          ))}
        </div>
      ) : (
        <div
          ref={list}
          role="listbox"
          id={id}
          aria-label="Vault results"
          aria-busy={waiting}
          {...stylex.props(s.scroll)}
        >
          {hits.map((hit, i) => (
            <Result key={hit.id} id={id + "-" + i} hit={hit} open={choose} active={i === active} />
          ))}
        </div>
      )}
    </section>
  );
}
