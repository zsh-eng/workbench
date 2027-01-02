import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKey,
} from "react";
import {
  Check,
  FilePlus2,
  FileText,
  Heading,
  Link2,
  List,
  Pin,
  Search,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { d, t } from "../design/tokens.stylex";
import { Material } from "../design/Material";
import { NativePalette, type NativePresentation } from "./NativePalette";
import { android, composingKey } from "../design/platform";
import { ActionIcon } from "../design/ActionIcon";
import { Icon, Keys, fileIcon, ui } from "../design/ui";
import { directory, displayName } from "../vault/records";
import { binding, commandHits } from "./commands";
import { panes, tabSuffixes } from "./layout";
import type { Controller } from "./controller";
import type { Mode, State } from "./workspace";
import type { SearchHit, Span } from "../search/types";
import { sameSearchTarget, selectionVisible } from "./search-selection";
import type { Text } from "@codemirror/state";

const s = stylex.create({
  big: { width: "100%", height: "100%", maxHeight: "none" },
  palette: {
    width: "min(620px,calc(100vw - 28px))",
    // The dialog has intrinsic height. A percentage max-height on its child
    // resolves to zero in WebKit, even when a viewport limit is available.
    // 46px header + 34px footer + 12px list padding + 22px heading.
    "--palette-row": d.row,
    "@media(pointer:coarse)": { "--palette-row": "47px" },
    height: "min(calc(114px + 10 * var(--palette-row)),calc(var(--screen,100dvh) - 90px))",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    height: 46,
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingInlineStart: 16,
    paddingInlineEnd: 8,
    color: t.faint,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: t.border,
  },
  phoneHeader: {
    height: 70,
    paddingInline: 16,
    gap: 10,
    borderBottomWidth: 0,
  },
  materialHeader: {
    height: 66,
    paddingInline: 8,
    gap: 2,
    borderBottomWidth: 0,
    backgroundColor: t.canvas,
  },
  searchWell: {
    display: "flex",
    alignItems: "center",
    paddingInlineStart: 13,
    paddingInlineEnd: 6,
    gap: 8,
    flexGrow: 1,
    minWidth: 0,
    height: 44,
    borderRadius: 24,
    backgroundColor: t.hover,
    color: t.muted,
  },
  mdWell: {
    backgroundColor: "transparent",
    paddingInlineStart: 8,
    paddingInlineEnd: 4,
    height: 48,
  },
  phoneQuery: { fontSize: "17px", letterSpacing: "-.01em" },
  mdQuery: { fontSize: "18px", letterSpacing: "0" },
  dismiss: {
    height: 44,
    width: 44,
    borderRadius: 24,
    color: t.ink,
    backgroundColor: t.hover,
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    ":active": { backgroundColor: t.chosen },
  },
  mdDismiss: { height: 48, width: 48, backgroundColor: "transparent" },
  clear: {
    height: 44,
    width: 44,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    color: t.muted,
    flexShrink: 0,
    borderRadius: 20,
    ":active": { backgroundColor: t.chosen },
  },
  chipRow: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    padding: 3,
    borderRadius: 28,
    marginInline: 16,
    minHeight: 38,
    backgroundColor: t.chosen,
    marginBottom: 6,
    flexShrink: 0,
  },
  chipRowMd: {
    gap: 8,
    padding: 0,
    marginInline: 18,
    minHeight: 40,
    backgroundColor: "transparent",
    "@media(max-width:374px)": { gap: 5, marginInline: 12 },
  },
  segment: {
    fontSize: "14px",
    fontWeight: 510,
    flexGrow: 1,
    flexBasis: 0,
    height: 44,
    textAlign: "center",
    borderRadius: 22,
    color: t.ink,
    minWidth: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  segmentIcon: {
    display: "inline-flex",
    width: 19,
    "@media(max-width:374px)": { display: "none" },
  },
  chipMd: {
    color: t.muted,
    letterSpacing: ".005em",
    borderRadius: 12,
    flexBasis: "auto",
    flexGrow: 0,
    paddingInline: 14,
    boxShadow: "inset 0 0 0 1px var(--line)",
    height: 44,
    "@media(max-width:374px)": { paddingInline: 7 },
  },
  activeSegment: { backgroundColor: t.pop, color: t.ink, boxShadow: t.miniShadow, fontWeight: 610 },
  activeChip: { backgroundColor: t.chosen, color: t.ink, boxShadow: "none" },
  resultMobile: {
    minHeight: 51,
    gap: 14,
    fontSize: "16px",
    paddingInline: 13,
    paddingBlock: 8,
    borderRadius: 13,
  },
  resultMaterial: { gap: 17, minHeight: 54, letterSpacing: ".003em", borderRadius: 18 },

  phoneSub: { fontSize: "13px", maxWidth: "38%" },
  mdSub: { fontSize: "14px" },
  phoneTitle: { fontWeight: 470, lineHeight: 1.33 },
  phoneGroup: {
    fontSize: "14px",
    color: t.muted,
    height: 38,
    paddingInlineStart: 14,
    paddingInlineEnd: 12,
    fontWeight: 580,
    marginTop: 3,
  },
  groupMd: { color: t.accent, fontSize: "14px", fontWeight: 510, letterSpacing: ".005em" },
  selectIcon: {
    display: "inline-flex",
    width: 24,
    justifyContent: "center",
    alignItems: "center",
    color: t.muted,
    flexShrink: 0,
  },
  mobileList: {
    paddingBottom: "max(12px,env(safe-area-inset-bottom))",
    paddingInline: 9,
    paddingTop: 0,
    scrollPaddingBlock: 8,
  },
  mobileSnippet: { fontSize: "14px", marginTop: 4 },

  query: {
    height: "100%",
    flexBasis: 0,
    minWidth: 0,
    flexGrow: 1,
    color: t.ink,
    outlineStyle: "none",
    fontSize: "15px",
    letterSpacing: "-.015em",
    caretColor: t.accent,
  },
  tabs: { gap: 2, flexShrink: 0 },
  mode: {
    height: 26,
    paddingInline: 8,
    fontSize: d.small,
    fontWeight: 500,
    borderRadius: d.m,
    color: { default: t.faint, ":hover": t.ink },
    backgroundColor: { default: "transparent", ":hover": t.hover },
    "@media(pointer:coarse)": { height: 38, paddingInline: 13 },
  },
  group: {
    paddingInline: 10,
    height: 22,
    display: "flex",
    alignItems: "center",
    color: t.faint,
    fontWeight: 500,
    fontSize: d.small,
  },
  nextGroup: { marginTop: 5 },
  pinnedHeading: {
    position: "sticky",
    top: 0,
    height: 28,
    paddingBlockStart: 6,
    zIndex: 1,
    backgroundColor: t.pop,
  },
  pinnedList: { paddingBlockStart: 0, scrollPaddingBlockStart: 28 },
  list: {
    paddingInline: 6,
    paddingBlock: 6,
    scrollPaddingBlock: 6,
    flexGrow: 1,
    flexBasis: 0,
    overscrollBehavior: "contain",
    overflowX: "hidden",
    overflowY: "auto",
  },
  result: {
    display: "flex",
    width: "100%",
    minHeight: "var(--palette-row)",
    borderRadius: d.m,
    alignItems: "center",
    gap: 8,
    paddingInline: 10,
    paddingBlock: 4,
    fontSize: d.ui,
    color: t.ink,
  },
  // Offscreen desktop rows already have a minimum height. Their contents can
  // wait until the browser brings them near the scrolling viewport.
  offscreen: { contentVisibility: "auto", containIntrinsicBlockSize: "auto 0px" },
  touch: { "@media(pointer:coarse)": { fontSize: "15px" } },
  preview: { minHeight: 50 },
  hover: { "@media (hover:hover)": { ":hover": { backgroundColor: t.hover } } },
  active: { backgroundColor: t.chosen },
  desktopActive: {
    backgroundColor: t.accentSoft,
    "@media (forced-colors:active)": { outline: "2px solid Highlight", outlineOffset: -2 },
  },
  info: { gap: 12, alignItems: "baseline" },
  icon: { color: t.muted, flexShrink: 0 },
  name: { fontWeight: 500, lineHeight: 1.4 },
  check: { flexShrink: 0, alignSelf: "center", color: t.accent, marginInlineStart: -5 },
  sub: {
    fontSize: d.small,
    color: t.faint,
    flexShrink: 0,
    maxWidth: "42%",
    marginInlineStart: "auto",
    gap: 10,
    fontVariantNumeric: "tabular-nums",
  },
  // Keep the nearest folder or words in view. <bdi> preserves the text's own direction.
  tail: { direction: "rtl" },
  context: {
    display: "inline-block",
    verticalAlign: "top",
    maxWidth: "44%",
  },
  line: { flexShrink: 0 },
  match: { borderRadius: 2, color: t.ink, backgroundColor: t.hit },
  resultText: {
    // An ellipsis can inherit the highlight of a clipped word.
    textOverflow: "clip",
    maskImage: "linear-gradient(to right,black calc(100% - 12px),transparent)",
    fontSize: d.ui,
    color: t.muted,
    display: "block",
    marginTop: 3,
    lineHeight: 1.45,
    minWidth: 0,
  },
  footer: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 8,
    backgroundColor: t.panel,
    height: 34,
    paddingInlineStart: 16,
    paddingInlineEnd: 10,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: t.border,
    color: t.muted,
    fontSize: d.small,
  },
  shortcut: { display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0 },
  show: { fontWeight: 500, color: t.ink },
  blank: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    gap: 4,
    textAlign: "center",
    maxWidth: 330,
    margin: "auto",
    paddingInline: 12,
    fontSize: d.ui,
    color: t.faint,
    lineHeight: "22px",
  },
  blankHeading: { fontWeight: 500, fontSize: "14px", color: t.muted },
  action: {
    padding: "3px 6px",
    borderRadius: d.s,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
});
const modes: Record<Mode, [string, string, LucideIcon]> = {
  commands: ["Type a command…", "Commands", Search],
  open: ["Go to a file…", "Recent", Search],
  search: ["Search the vault…", "Search", Search],
  pins: ["Filter pinned notes…", "Pinned notes", Pin],
  tabs: ["Filter tabs…", "Open tabs", List],
  trash: ["Filter Trash…", "Trash", Trash2],
  headings: ["Go to heading…", "Outline", Heading],
  backlinks: ["Filter backlinks…", "Backlinks", Link2],
};
export type Option = {
  key: string;
  name: string;
  Icon: LucideIcon;
  extra?: string;
  keymap?: string;
  file?: string;
  pane?: string;
  tab?: string;
  command?: string;
  span?: Span;
  headingDoc?: Text;
  hit?: SearchHit;
  nameMatch?: Span;
  chosen?: boolean;
  create?: string;
  restore?: boolean;
};
function highlight(hit: SearchHit, mobile: boolean) {
  // The worker's excerpt can start halfway through a heading and end in
  // a table. Keep the matching line and the original UTF-16 hit offsets.
  const { snippet, highlights } = hit;
  const first = highlights[0];
  if (!first) return snippet;
  const prefix = snippet.slice(0, first.from);
  let context = prefix
    .slice(prefix.lastIndexOf("\n") + 1)
    .replace(/^\s*(?:#{1,6}|>|[-*+](?:\s+\[[ xX]\])?|\d+[.)])\s+/, "")
    .trimStart()
    .replace(/\s+/g, " ");
  // Prefer a whole word at the left edge. CSS limits long unbroken
  // words and wide characters without measuring the DOM while typing.
  const limit = mobile ? 15 : 34;
  if (context.length > limit) {
    const word = context.indexOf(" ", context.length - limit);
    if (word >= 0 && word < context.length - 1) context = "…" + context.slice(word + 1);
  }
  const nodes: React.ReactNode[] = [];
  if (context) {
    nodes.push(
      <span key="before" {...stylex.props(ui.truncate, s.tail, s.context)}>
        <bdi>{context.trimEnd()}</bdi>
      </span>,
    );
    if (context.endsWith(" ")) nodes.push(" ");
  }
  const next = snippet.indexOf("\n", first.to);
  const end = next === -1 ? snippet.length : next;
  let start = first.from;
  for (const { from, to } of highlights) {
    if (from >= end) break;
    if (from < start) continue;
    nodes.push(
      snippet.slice(start, from),
      <mark key={from} {...stylex.props(s.match)}>
        {snippet.slice(from, to)}
      </mark>,
    );
    start = to;
  }
  nodes.push(snippet.slice(start, end));
  return nodes;
}
function searchResult(h: SearchHit, mode: Mode): Option {
  const full = mode === "search" && h.to > h.from;
  const name = displayName(h.path);
  const offset = full ? -1 : h.snippet.indexOf(name);
  const match =
    offset < 0
      ? undefined
      : h.highlights.find(({ from, to }) => from >= offset && to <= offset + name.length);
  return {
    key: h.id,
    file: h.id,
    name,
    nameMatch: match ? { from: match.from - offset, to: match.to - offset } : undefined,
    Icon: fileIcon(h.path),
    extra: directory(h.path),
    hit: full ? h : undefined,
    span: full ? { from: h.from, to: h.to } : undefined,
  };
}

// A key repeat only changes the two rows at either end of the move.
const Result = memo(function Result({
  row,
  position,
  selected,
  showSelection,
  mobile,
  choose,
}: {
  row: Option;
  position: number;
  selected: boolean;
  showSelection: boolean;
  mobile: boolean;
  choose: (row: Option, beside: boolean) => void;
}) {
  const material = mobile && android;
  const { name, nameMatch } = row;
  return (
    <button
      data-result
      id={"opt-" + position}
      type="button"
      {...stylex.props(
        s.result,
        !mobile && [s.touch, s.offscreen],
        !mobile && row.hit && s.preview,
        !mobile && !selected && s.hover,
        mobile && s.resultMobile,
        material && s.resultMaterial,
        selected && showSelection && (mobile ? s.active : s.desktopActive),
      )}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => choose(row, e.metaKey || e.ctrlKey || e.altKey)}
      tabIndex={-1}
      role="option"
      aria-selected={selected}
    >
      {(row.command || row.Icon !== FileText) &&
        (mobile ? (
          <span {...stylex.props(s.selectIcon)}>
            {row.command ? (
              <ActionIcon icon={row.Icon} id={row.command} />
            ) : (
              <row.Icon size={21} strokeWidth={1.85} aria-hidden />
            )}
          </span>
        ) : (
          <row.Icon size={16} {...stylex.props(s.icon)} aria-hidden />
        ))}
      <span {...stylex.props(ui.col, ui.fill)}>
        <span {...stylex.props(ui.row, s.info)}>
          <span {...stylex.props(ui.truncate, s.name, mobile && s.phoneTitle)}>
            {nameMatch ? (
              <>
                {name.slice(0, nameMatch.from)}
                <mark {...stylex.props(s.match)}>{name.slice(nameMatch.from, nameMatch.to)}</mark>
                {name.slice(nameMatch.to)}
              </>
            ) : (
              name
            )}
          </span>
          {row.chosen && (
            <Check size={mobile ? 16 : 14} aria-label="Current" {...stylex.props(s.check)} />
          )}
          {!row.command && (row.extra || row.hit) && (
            <span {...stylex.props(ui.row, s.sub, mobile && s.phoneSub, material && s.mdSub)}>
              {row.extra && (
                <span title={row.extra} {...stylex.props(ui.truncate, s.tail)}>
                  <bdi>{row.extra}</bdi>
                </span>
              )}
              {row.hit && <span {...stylex.props(s.line)}>L{row.hit.line}</span>}
            </span>
          )}
        </span>
        {row.hit && (
          <span {...stylex.props(ui.truncate, s.resultText, mobile && s.mobileSnippet)}>
            {highlight(row.hit, mobile)}
          </span>
        )}
      </span>
      {row.restore && <span {...stylex.props(ui.accent)}>Restore</span>}
      {row.keymap && !mobile && <Keys chord={row.keymap} />}
    </button>
  );
});

const noResults: Option[] = [];
type Step = -8 | -1 | 1 | 8;
function stepIndex(index: number, count: number, step: Step) {
  return Math.abs(step) === 1
    ? (index + count + step) % count
    : Math.min(count - 1, Math.max(0, index + step));
}

export function Palette({
  c,
  state,
  mode,
  initial,
  native,
}: {
  c: Controller;
  state: State;
  mode: Mode;
  initial?: string;
  native?: NativePresentation;
}) {
  const { w } = c;
  const { mobile } = state;
  const material = android && mobile;
  const [resume] = useState(() =>
    mobile && !native && c.mobileSearch?.file === w.active && c.mobileSearch.mode === mode
      ? c.mobileSearch
      : undefined,
  );
  const [query, setQuery] = useState(initial ?? resume?.query ?? "");
  const restore = useRef(resume?.row);
  const [result, complete] = useState<{ key: string; revision: number; rows: Option[] }>();
  const [index, select] = useState(0);
  const field = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const queued = useRef<{
    key: string;
    steps: Step[];
    enter?: { beside: boolean; target?: Option };
  } | null>(null);
  const queryKey = mode + "|" + query;
  const [prompt, title, Symbol] = modes[mode];
  const treeFile = state.layer?.type === "palette" ? state.layer.treeFile : undefined;
  const instant = useMemo(() => {
    if (mode === "commands")
      return commandHits(query, c.list(treeFile)).map<Option>((v) => ({
        key: v.id,
        name: v.name,
        Icon: v.icon,
        extra: v.group,
        command: v.id,
        keymap: binding(state.settings, v.id),
      }));
    if (
      mode === "pins" ||
      mode === "tabs" ||
      mode === "trash" ||
      (mode === "open" && !query.trim())
    ) {
      const data: Option[] = [];
      const match = query.trim().toLowerCase();
      const add = (file: string, pane?: string, tab?: string, suffix = "") => {
        const entry = w.entry(file);
        if (
          !entry ||
          entry.deleted !== (mode === "trash") ||
          !entry.path.toLowerCase().includes(match)
        )
          return;
        data.push({
          file,
          pane,
          tab,
          key: (pane ?? "") + (tab ?? file),
          name: displayName(entry.path) + suffix,
          restore: mode === "trash",
          Icon: fileIcon(entry.path),
          extra: directory(entry.path),
          chosen:
            mode !== "trash" &&
            w.active === file &&
            (!pane || (pane === w.pane.id && tab === w.pane.current)),
        });
      };
      if (mode === "open") {
        const unique = new Set([w.active, ...state.recents, ...state.sidebar.pins]);
        for (const id of unique) if (id) add(id);
        if (data.length < 8) {
          for (const entry of w
            .catalog(state.revision)
            .filter((e) => !e.deleted)
            .sort((a, b) => b.updatedAt - a.updatedAt)) {
            if (!unique.has(entry.id)) add(entry.id);
            if (data.length >= 10) break;
          }
        }
      } else if (mode === "pins") {
        for (const id of state.sidebar.pins) add(id);
      } else if (mode === "tabs") {
        for (const p of panes(state.layout.root)) {
          const suffixes = tabSuffixes(p);
          for (const { id, file } of p.tabs) add(file, p.id, id, suffixes.get(id));
        }
      } else for (const e of w.catalog(state.revision)) if (e.deleted) add(e.id);
      return data;
    }
    if (mode === "search" && !query.trim()) return [];
    return undefined;
  }, [
    mode,
    query,
    c,
    w,
    state.revision,
    state.recents,
    state.sidebar.pins,
    treeFile,
    state.layout,
    state.settings,
  ]);
  useEffect(() => {
    if (instant !== undefined) return;
    let ignore = false;
    async function load() {
      if (mode === "headings") {
        const source = w.current;
        if (source?.kind !== "note") return [];
        const { doc, headings } = await c.outline(source);
        return headings
          .filter((h) => h.title.toLowerCase().includes(query.toLowerCase()))
          .map<Option>((h) => ({
            key: String(h.from),
            name: h.title,
            file: source.id,
            headingDoc: doc,
            Icon: Heading,
            extra: "Line " + h.line,
            span: h,
          }));
      }
      if (mode === "backlinks") {
        const links = await w.index.backlinks(w.active);
        return links
          .filter((h) => h.sourcePath.toLowerCase().includes(query.toLowerCase()))
          .map<Option>((h) => ({
            key: h.sourceId + h.from,
            name: displayName(h.sourcePath),
            file: h.sourceId,
            extra: "Line " + h.line,
            Icon: Link2,
            span: h,
          }));
      }
      const results = await w.index.search(query, {
        mode: mode === "search" ? "search" : "open",
        limit: 80,
      });
      const data = results.map((h) => searchResult(h, mode));
      if (mode === "open" && query.trim() && !data.length)
        data.push({
          key: "new",
          name: "Create “" + query.trim() + "”",
          Icon: FilePlus2,
          create: query.trim(),
        });
      return data;
    }
    void load()
      .then((next) => {
        if (!ignore) {
          complete({ key: queryKey, revision: state.revision, rows: next });
        }
      })
      .catch((error) => {
        if (ignore) return;
        queued.current = null;
        complete({ key: queryKey, revision: state.revision, rows: [] });
        w.error(error);
      });
    return () => {
      ignore = true;
    };
  }, [c, w, mode, query, queryKey, instant, state.revision]);
  const waiting = !instant && (result?.key !== queryKey || result.revision !== state.revision);
  const choices = instant ?? result?.rows ?? noResults;
  const active = Math.min(index, choices.length - 1);
  useLayoutEffect(() => {
    if (resume) c.rememberMobileSearch();
    field.current?.focus();
    if (!initial) field.current?.select();
  }, [mode, initial, resume, c]);
  useLayoutEffect(() => {
    if (waiting || !restore.current) return;
    const position = choices.findIndex((row) => row.key === restore.current);
    if (position >= 0) select(position);
    restore.current = undefined;
  }, [waiting, choices]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [queryKey]);
  useLayoutEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active, waiting]);
  const choose = useCallback(
    (row?: Option, beside = false) => {
      if (!row || waiting) return;
      if (!instant) {
        if (!result?.rows.includes(row)) return;
        // A save reaches the worker one frame before the workspace publishes
        // its revision. Keep the exact pick through that gap, even if the
        // list still looks ready. A dismissed palette cannot replay a pick.
        if (result.revision !== w.indexedRevision) {
          if (state.layer?.type === "palette" && state.layer === w.state.layer)
            queued.current = { key: result.key, steps: [], enter: { beside, target: row } };
          return;
        }
      }
      // Leave the journal only after a confirmed vault pick. Escape keeps
      // the document, cursor and scroll position exactly where they were.
      if (
        w.state.journal &&
        row.command !== "view.journal" &&
        row.command !== "view.quickOpen" &&
        row.command !== "view.commands"
      )
        c.run("journal.notes");
      if (row.command) return c.run(row.command);
      if (row.create) {
        void c.create(row.create).catch((e) => {
          w.layer();
          w.error(e);
        });
        return;
      }
      if (!row.file) return;
      if (mode === "trash") {
        const entry = w.vault.entries.get(row.file);
        if (native) w.layer();
        if (entry?.deleted) void c.trash(entry, false).catch(w.error);
        return;
      }
      if (mobile && !native && (mode === "open" || mode === "search") && query.trim())
        c.rememberMobileSearch({ mode, file: row.file, row: row.key, query });
      if (row.tab && !beside) return c.selectTab(row.tab, row.pane);
      if (row.hit) return c.openHit(row.hit, beside);
      if (row.headingDoc && row.span) {
        const source = w.current;
        if (!source || source.id !== row.file || w.documents.get(source).doc !== row.headingDoc)
          return w.notify("This heading changed.");
        return c.open(row.file, {
          side: beside ? "right" : undefined,
          seek: { ...row.span, indexed: true },
        });
      }
      c.open(row.file, {
        side: beside ? "right" : undefined,
        seek: row.span,
        pane: row.pane,
        tab: row.tab,
      });
    },
    [c, w, mode, waiting, instant, result, state.layer, mobile, native, query],
  );
  // The search worker can take longer than the next keystroke, especially
  // while opening a large vault. Never choose a row from the previous query.
  const resolveQueued = useEffectEvent(() => {
    const request = queued.current;
    if (!request || request.key !== queryKey || waiting) return;
    // Apply navigation as soon as its rows are visible. If a save is still
    // unpublished, choose() will retain the resolved target until it is safe.
    queued.current = null;
    if (!choices.length || state.layer?.type !== "palette" || state.layer !== w.state.layer) return;
    let next = active;
    for (const step of request.steps) next = stepIndex(next, choices.length, step);
    if (next !== active) select(next);
    if (!request.enter) return;
    const { target, beside } = request.enter;
    // The same offset can be a different heading after a concurrent edit.
    // Replay a refresh only if the original target still exists.
    const row =
      target === undefined
        ? choices[next]
        : choices.find(
            (row) =>
              row.key === target.key &&
              row.file === target.file &&
              row.headingDoc === target.headingDoc &&
              sameSearchTarget(target.hit, row.hit),
          );
    choose(row, beside);
  });
  useLayoutEffect(() => {
    if (!waiting) resolveQueued();
  }, [queryKey, waiting, result]);
  if (native)
    return (
      <NativePalette
        {...native}
        mode={mode}
        title={title}
        prompt={prompt}
        query={query}
        choices={choices}
        waiting={waiting}
        choose={(row) => {
          // UIKit has already committed to closing for a navigation pick.
          // Retire its layer even if the target changed during dismissal.
          if (row.file && mode !== "trash") w.layer();
          choose(row);
        }}
        dismiss={c.dismiss}
        change={(next, value) => {
          setQuery(value);
          if (mode !== next) c.pick(next, value);
        }}
      />
    );
  function pending() {
    if (queued.current?.key !== queryKey) queued.current = { key: queryKey, steps: [] };
    return queued.current;
  }
  const grouped = mode === "commands" && !query.trim();
  function activate(beside = false) {
    if (
      active >= 0 &&
      (!waiting || result?.key === queryKey) &&
      !selectionVisible(list.current, !mobile && !grouped)
    ) {
      field.current?.focus({ preventScroll: true });
      return;
    }
    if (waiting)
      pending().enter = {
        beside,
        target: result?.key === queryKey ? choices[active] : undefined,
      };
    else choose(choices[active], beside);
  }
  const keydown = (event: ReactKey<HTMLInputElement>) => {
    if (composingKey(event.nativeEvent)) return;
    const k = event.key,
      n = choices.length;
    if (k === "Enter") {
      event.preventDefault();
      if (!event.repeat) activate(event.metaKey || event.ctrlKey || event.altKey);
      return;
    }
    if (k === "Tab" && !event.shiftKey && ["open", "search", "commands"].includes(mode)) {
      event.preventDefault();
      c.pick(mode === "open" ? "search" : mode === "search" ? "commands" : "open", query);
      return;
    }
    let step: Step;
    if (k === "ArrowDown" || (event.ctrlKey && k === "n")) step = 1;
    else if (k === "ArrowUp" || (event.ctrlKey && k === "p")) step = -1;
    else if (k === "PageDown") step = 8;
    else if (k === "PageUp") step = -8;
    else return;
    // During a new search the previous rows only keep the list stable.
    // Wrap arrows and clamp page moves against the incoming count instead.
    if (waiting && result?.key !== queryKey) {
      event.preventDefault();
      const request = pending();
      request.enter = undefined;
      request.steps.push(step);
    } else if (n) {
      event.preventDefault();
      queued.current = null;
      select(stepIndex(active, n, step));
    }
  };
  const collection = mode === "tabs" || mode === "pins" || mode === "trash";
  const hasModes = mode === "open" || mode === "search" || mode === "commands";
  const switcher = hasModes && (
    <div
      role="group"
      aria-label="Search mode"
      {...stylex.props(mobile ? s.chipRow : [ui.row, s.tabs], material && s.chipRowMd)}
    >
      {(["open", "search", "commands"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-label={m === "open" ? "Quick open" : modes[m][1]}
          aria-pressed={mode === m}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (mode !== m) c.pick(m, query);
            else field.current?.focus();
          }}
          {...stylex.props(
            mobile ? s.segment : s.mode,
            material && s.chipMd,
            mode === m && (material ? s.activeChip : mobile ? s.activeSegment : ui.selected),
          )}
        >
          {material && (
            <span {...stylex.props(s.segmentIcon)}>
              <Material
                size={19}
                name={
                  mode === m
                    ? "check"
                    : m === "open"
                      ? "folder"
                      : m === "search"
                        ? "search"
                        : "bolt"
                }
              />
            </span>
          )}
          {m === "open" ? "Files" : m === "search" ? "Text" : "Commands"}
        </button>
      ))}
    </div>
  );
  const input = (
    <input
      {...stylex.props(s.query, mobile && s.phoneQuery, material && s.mdQuery)}
      ref={field}
      placeholder={prompt}
      aria-label={title === "Recent" ? "Quick open" : title}
      value={query}
      onChange={(e) => {
        queued.current = null;
        restore.current = undefined;
        setQuery(e.target.value);
        select(0);
      }}
      onKeyDown={keydown}
      onBlur={() => {
        queued.current = null;
      }}
      spellCheck={false}
      autoCorrect="off"
      autoComplete="off"
      autoCapitalize="off"
      enterKeyHint={mode === "search" ? "search" : "go"}
      role="combobox"
      aria-controls="suggestions"
      aria-expanded="true"
      aria-activedescendant={!waiting && active >= 0 ? "opt-" + active : undefined}
    />
  );
  return (
    <section {...stylex.props(s.palette, (mobile || collection) && s.big)}>
      <div {...stylex.props(s.header, mobile && s.phoneHeader, material && s.materialHeader)}>
        {mobile ? (
          <>
            {material && (
              <button
                aria-label="Dismiss"
                {...stylex.props(s.dismiss, s.mdDismiss)}
                onClick={c.dismiss}
              >
                <Material name="arrow_back" />
              </button>
            )}
            <div {...stylex.props(s.searchWell, material && s.mdWell)}>
              {!material && <Search size={19} strokeWidth={2.15} aria-hidden />}
              {input}
              {query && (
                <button
                  aria-label="Clear"
                  {...stylex.props(s.clear)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    queued.current = null;
                    setQuery("");
                    select(0);
                    field.current?.focus();
                  }}
                >
                  {material ? <Material name="close" /> : <X size={18} strokeWidth={2.3} />}
                </button>
              )}
            </div>
            {!material && (
              <button aria-label="Dismiss" {...stylex.props(s.dismiss)} onClick={c.dismiss}>
                <X size={21} strokeWidth={2.1} />
              </button>
            )}
          </>
        ) : (
          <>
            <Symbol size={16} aria-hidden />
            {input}
            {switcher}
            {collection && <Icon label={"Close " + title} icon={X} onClick={c.dismiss} />}
          </>
        )}
      </div>
      {mobile && switcher}
      <div
        id="suggestions"
        role="listbox"
        ref={list}
        aria-label="Results"
        {...stylex.props(s.list, !mobile && !grouped && s.pinnedList, mobile && s.mobileList)}
        aria-busy={waiting}
        aria-disabled={waiting || undefined}
      >
        {choices.length > 0 && !grouped && (
          <div
            {...stylex.props(
              s.group,
              mobile ? s.phoneGroup : s.pinnedHeading,
              material && s.groupMd,
            )}
            role="presentation"
          >
            {hasModes && query.trim() ? "Results" : title}
          </div>
        )}
        {choices.map((row, i) => (
          <Fragment key={row.key}>
            {grouped && row.extra !== choices[i - 1]?.extra && (
              <div
                {...stylex.props(
                  s.group,
                  i > 0 && s.nextGroup,
                  mobile && s.phoneGroup,
                  material && s.groupMd,
                )}
                role="presentation"
              >
                {row.extra}
              </div>
            )}
            <Result
              row={row}
              position={i}
              selected={active === i}
              showSelection={!mobile || !!query || index > 0}
              mobile={mobile}
              choose={choose}
            />
          </Fragment>
        ))}
        {!waiting && !choices.length && (
          <p role="status" {...stylex.props(s.blank)}>
            {mode === "search" && !query.trim() ? (
              <>
                <span {...stylex.props(s.blankHeading)}>Search across notes</span>
                <span>Try "exact phrases", #tags or path:folder</span>
              </>
            ) : mode === "trash" && !query ? (
              "Trash is empty."
            ) : mode === "pins" && !query ? (
              "No pinned notes."
            ) : (
              "No matches."
            )}
          </p>
        )}
      </div>
      {!mobile && (
        <footer {...stylex.props(s.footer)}>
          {hasModes && (
            <span {...stylex.props(s.shortcut, ui.quiet)}>
              <Keys chord="Tab" caps />
              Switch mode
            </span>
          )}
          <span {...stylex.props(ui.fill)} />
          {mode !== "commands" && mode !== "trash" && !choices[active]?.create && (
            <button
              {...stylex.props(s.shortcut, s.action)}
              disabled={active < 0 || waiting}
              onClick={() => activate(true)}
            >
              Open beside
              <Keys caps chord="Mod+Enter" />
            </button>
          )}
          <button
            {...stylex.props(s.shortcut, s.action, s.show)}
            disabled={active < 0 || waiting}
            onClick={() => activate()}
          >
            {mode === "trash"
              ? "Restore"
              : mode === "commands"
                ? "Run"
                : choices[active]?.create
                  ? "Create"
                  : "Open"}
            <Keys caps chord="Enter" />
          </button>
        </footer>
      )}
    </section>
  );
}
