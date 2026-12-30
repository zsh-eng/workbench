import {
  Fragment,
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
  Command,
  FilePlus2,
  FileText,
  FileSearch,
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
import { android } from "../design/platform";
import { ActionIcon } from "../design/ActionIcon";
import { Icon, Keys, fileIcon, ui } from "../design/ui";
import { directory, displayName } from "../vault/records";
import { commandHits } from "./commands";
import { panes } from "./layout";
import type { Controller } from "./controller";
import type { Mode, State } from "./workspace";
import type { SearchHit, Span } from "../search/types";

const s = stylex.create({
  big: { width: "100%", height: "100%", maxHeight: "none" },
  palette: {
    width: "min(604px,calc(100vw - 28px))",
    // The dialog has intrinsic height. A percentage max-height on its child
    // resolves to zero in WebKit, even when a viewport limit is available.
    height: "min(var(--palette-height,449px),calc(var(--screen,100dvh) - 90px))",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    height: 57,
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 11,
    paddingInline: 17,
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
    height: 38,
    width: 38,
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
    height: 34,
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
    height: 38,
    "@media(max-width:374px)": { paddingInline: 12 },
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
  caption: { flexDirection: "column", alignItems: "flex-start", gap: 2 },
  phoneSub: { fontSize: "13.5px", maxWidth: "100%", color: t.muted, lineHeight: 1.25 },
  mdSub: { fontSize: "14px" },
  phoneTitle: { fontWeight: 470, lineHeight: 1.33 },
  phoneMark: { backgroundColor: t.chosen },
  phoneGroup: {
    fontSize: "14px",
    color: t.muted,
    height: 38,
    paddingInlineStart: 14,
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
  },
  mobileSnippet: { fontSize: "14px", marginTop: 3 },

  query: {
    height: "100%",
    flexBasis: 0,
    minWidth: 0,
    flexGrow: 1,
    color: t.ink,
    outlineStyle: "none",
    fontSize: "15px",
    letterSpacing: "-.017em",
  },
  tabs: { gap: 3, flexShrink: 0 },
  mode: { height: 26, width: 26, borderRadius: d.m },
  group: {
    paddingInline: 11,
    height: 29,
    display: "flex",
    alignItems: "center",
    gap: 5,
    color: t.faint,
    fontWeight: 500,
    fontSize: "11.5px",
  },
  list: {
    paddingInline: 7,
    paddingBlock: 4,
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
    minHeight: 37,
    borderRadius: d.m,
    alignItems: "center",
    gap: 11,
    paddingInline: 12,
    paddingBlock: 6,
    fontSize: "13.5px",
    color: t.ink,
    "@media(pointer:coarse)": { minHeight: 47, fontSize: "15px" },
  },
  hover: { "@media (hover:hover)": { ":hover": { backgroundColor: t.hover } } },
  active: { backgroundColor: t.chosen },
  info: { gap: 10, alignItems: "baseline" },
  icon: { color: t.muted, flexShrink: 0 },
  name: { fontWeight: 500, maxWidth: "100%" },
  sub: { fontSize: d.small, color: t.faint, flexShrink: 3, minWidth: 0 },
  resultText: {
    // An ellipsis can inherit the highlight of a clipped word.
    textOverflow: "clip",
    maskImage: "linear-gradient(to right,black calc(100% - 12px),transparent)",
    fontSize: "12.5px",
    color: t.muted,
    display: "block",
    marginTop: 3,
    lineHeight: 1.5,
    minWidth: 0,
  },
  footer: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 16,
    backgroundColor: t.panel,
    height: 42,
    paddingInline: 16,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: t.border,
    color: t.muted,
    fontSize: d.small,
  },
  shortcut: { display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0 },
  show: { fontWeight: 500, color: t.ink },
  blank: {
    padding: 32,
    textAlign: "center",
    maxWidth: 355,
    margin: "auto",
    fontSize: d.ui,
    color: t.faint,
    lineHeight: "22px",
  },
  action: {
    padding: "3px 6px",
    borderRadius: d.s,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  extra: { color: t.faint, flexShrink: 0 },
});
const modes: Record<Mode, [string, string, LucideIcon]> = {
  commands: ["Type a command…", "Commands", Command],
  open: ["Go to a file…", "Recent", FileSearch],
  search: ["Search the vault…", "Search", Search],
  pins: ["Filter pinned notes…", "Pinned notes", Pin],
  tabs: ["Filter tabs…", "Open tabs", List],
  trash: ["Filter Trash…", "Trash", Trash2],
  headings: ["Go to heading…", "Outline", Heading],
  backlinks: ["Filter backlinks…", "Backlinks", Link2],
};
type Option = {
  key: string;
  name: string;
  Icon: LucideIcon;
  extra?: string;
  keymap?: string;
  file?: string;
  pane?: string;
  command?: string;
  span?: Span;
  hit?: SearchHit;
  chosen?: boolean;
  create?: string;
};
function highlight(hit: SearchHit) {
  const nodes: React.ReactNode[] = [];
  let start = 0;
  for (const { from, to } of hit.highlights) {
    if (from < start) continue;
    nodes.push(
      hit.snippet.slice(start, from),
      <mark key={from}>{hit.snippet.slice(from, to)}</mark>,
    );
    start = to;
  }
  nodes.push(hit.snippet.slice(start));
  return nodes;
}
function searchResult(h: SearchHit, mode: Mode): Option {
  const full = mode === "search" && h.field === "body";
  return {
    key: h.id,
    file: h.id,
    name: displayName(h.path),
    Icon: fileIcon(h.path),
    extra: directory(h.path),
    hit: full ? h : undefined,
    span: full ? { from: h.from, to: h.to } : undefined,
  };
}

export function Palette({
  c,
  state,
  mode,
  initial,
}: {
  c: Controller;
  state: State;
  mode: Mode;
  initial?: string;
}) {
  const { w } = c;
  const { mobile } = state;
  const material = android && mobile;
  const [query, setQuery] = useState(initial ?? "");
  const [rows, setRows] = useState<Option[]>([]);
  const [ready, complete] = useState("");
  const [index, select] = useState(0);
  const field = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const queued = useRef<{ key: string; index: number; beside: boolean } | null>(null);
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
        keymap: state.settings.keymap[v.id] ?? v.chord,
      }));
    if (
      mode === "pins" ||
      mode === "tabs" ||
      mode === "trash" ||
      (mode === "open" && !query.trim())
    ) {
      const data: Option[] = [];
      const match = query.trim().toLowerCase();
      const add = (file: string, pane?: string) => {
        const entry = w.vault.entries.get(file);
        if (
          !entry ||
          entry.deleted !== (mode === "trash") ||
          !entry.path.toLowerCase().includes(match)
        )
          return;
        data.push({
          file,
          pane,
          key: (pane ?? "") + file,
          name: displayName(entry.path),
          Icon: fileIcon(entry.path),
          extra: directory(entry.path),
          chosen: mode !== "trash" && w.active === file && (!pane || pane === w.pane.id),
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
        for (const p of panes(state.layout.root)) for (const id of p.tabs) add(id, p.id);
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
        const meta = await w.index.metadata(w.active);
        return (meta?.headings ?? [])
          .filter((h) => h.title.toLowerCase().includes(query.toLowerCase()))
          .map<Option>((h) => ({
            key: String(h.from),
            name: h.title,
            file: w.active,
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
          setRows(next);
          complete(queryKey);
        }
      })
      .catch((error) => {
        if (ignore) return;
        queued.current = null;
        setRows([]);
        complete(queryKey);
        w.error(error);
      });
    return () => {
      ignore = true;
    };
  }, [c, w, mode, query, queryKey, instant, state.revision]);
  const waiting = !instant && ready !== queryKey;
  const choices = instant ?? rows;
  const active = Math.min(index, choices.length - 1);
  useLayoutEffect(() => {
    field.current?.focus();
    if (!initial) field.current?.select();
  }, [mode, initial]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [queryKey]);
  useLayoutEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function choose(row?: Option, beside = false) {
    if (!row || waiting) return;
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
      w.layer();
      void c.trash(w.vault.entries.get(row.file)!, false).catch(w.error);
      return;
    }
    c.open(row.file, { side: beside ? "right" : undefined, seek: row.span, pane: row.pane });
  }
  // The search worker can take longer than the next keystroke, especially
  // while opening a large vault. Never choose a row from the previous query.
  const resolveQueued = useEffectEvent(() => {
    const request = queued.current;
    if (!request || request.key !== queryKey || waiting) return;
    queued.current = null;
    choose(choices[Math.min(request.index, choices.length - 1)], request.beside);
  });
  useLayoutEffect(() => {
    if (!waiting) resolveQueued();
  }, [queryKey, waiting]);
  const keydown = (event: ReactKey<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const k = event.key,
      n = choices.length;
    if (k === "Enter") {
      event.preventDefault();
      const beside = event.metaKey || event.ctrlKey || event.altKey;
      if (waiting) queued.current = { key: queryKey, index, beside };
      else choose(choices[active], beside);
      return;
    }
    if (k === "Tab" && !event.shiftKey && ["open", "search", "commands"].includes(mode)) {
      event.preventDefault();
      c.pick(mode === "open" ? "search" : mode === "search" ? "commands" : "open", query);
      return;
    }
    if (!n) return;
    if (k === "ArrowDown" || k === "ArrowUp" || (event.ctrlKey && (k === "n" || k === "p"))) {
      event.preventDefault();
      select((active + n + (k === "ArrowDown" || k === "n" ? 1 : -1)) % n);
    } else if (k === "PageDown" || k === "PageUp") {
      event.preventDefault();
      select(Math.min(n - 1, Math.max(0, active + (k === "PageDown" ? 8 : -8))));
    }
  };
  // Only the two small, local collections use a shorter palette. Always
  // size from the unfiltered list so typing never moves the footer.
  const capacity =
    mode === "pins"
      ? state.sidebar.pins.length
      : mode === "tabs"
        ? panes(state.layout.root).reduce((n, p) => n + p.tabs.length, 0)
        : undefined;
  const bounds =
    mobile || capacity === undefined
      ? undefined
      : ({
          "--palette-height": Math.min(449, 146 + Math.max(1, capacity) * 37) + "px",
        } as React.CSSProperties);
  const hasModes = mode === "open" || mode === "search" || mode === "commands";
  const grouped = mode === "commands" && !query.trim();
  const input = (
    <input
      {...stylex.props(s.query, mobile && s.phoneQuery, material && s.mdQuery)}
      ref={field}
      placeholder={prompt}
      aria-label={title === "Recent" ? "Quick open" : title}
      value={query}
      onChange={(e) => {
        queued.current = null;
        setQuery(e.target.value);
        select(0);
      }}
      onKeyDown={keydown}
      spellCheck={false}
      autoCorrect="off"
      autoComplete="off"
      autoCapitalize="off"
      enterKeyHint={mode === "search" ? "search" : "go"}
      role="combobox"
      aria-controls="suggestions"
      aria-expanded="true"
      aria-activedescendant={active >= 0 ? "opt-" + active : undefined}
    />
  );
  return (
    <section {...stylex.props(s.palette, mobile && s.big)} style={bounds}>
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
            <Symbol size={19} aria-hidden />
            {input}
          </>
        )}
        {!mobile && hasModes && (
          <div {...stylex.props(ui.row, s.tabs)}>
            {(["open", "search", "commands"] as const).map((m) => (
              <Icon
                key={m}
                label={m === "open" ? "Quick open" : modes[m][1]}
                icon={modes[m][2]}
                xstyle={[s.mode, m === mode && ui.selected]}
                size={15}
                aria-pressed={mode === m}
                onClick={() => c.pick(m, query)}
              />
            ))}
          </div>
        )}
      </div>
      {mobile && hasModes && (
        <div
          role="group"
          aria-label="Search mode"
          {...stylex.props(s.chipRow, material && s.chipRowMd)}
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
                s.segment,
                material && s.chipMd,
                mode === m && (material ? s.activeChip : s.activeSegment),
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
      )}
      <div
        id="suggestions"
        role="listbox"
        ref={list}
        aria-label="Results"
        {...stylex.props(s.list, mobile && s.mobileList)}
        aria-busy={waiting}
      >
        {choices.length > 0 && !grouped && (
          <div
            {...stylex.props(s.group, mobile && s.phoneGroup, material && s.groupMd)}
            role="presentation"
          >
            {mode === "open" && query ? "Files" : title}
          </div>
        )}
        {choices.map((row, i) => (
          <Fragment key={row.key}>
            {grouped && row.extra !== choices[i - 1]?.extra && (
              <div
                {...stylex.props(s.group, mobile && s.phoneGroup, material && s.groupMd)}
                role="presentation"
              >
                {row.extra}
              </div>
            )}
            <button
              data-result
              id={"opt-" + i}
              type="button"
              {...stylex.props(
                s.result,
                !mobile && active !== i && s.hover,
                mobile && s.resultMobile,
                material && s.resultMaterial,
                active === i &&
                  (!mobile || !!query || index > 0) &&
                  (mobile ? s.phoneMark : s.active),
              )}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => choose(row, e.metaKey || e.ctrlKey || e.altKey)}
              tabIndex={-1}
              role="option"
              aria-selected={active === i}
            >
              {mobile ? (
                <span {...stylex.props(s.selectIcon, row.chosen && ui.accent)}>
                  {row.command ? (
                    <ActionIcon icon={row.Icon} id={row.command} />
                  ) : material && row.file && row.Icon === FileText ? (
                    <Material name="description" />
                  ) : (
                    <row.Icon size={21} strokeWidth={1.85} />
                  )}
                </span>
              ) : (
                <row.Icon size={16} {...stylex.props(s.icon)} />
              )}
              <span {...stylex.props(ui.col, ui.fill)}>
                <span {...stylex.props(ui.row, s.info, mobile && s.caption)}>
                  <span {...stylex.props(ui.truncate, s.name, mobile && s.phoneTitle)}>
                    {row.name}
                  </span>
                  {row.extra && !row.command && (
                    <span
                      {...stylex.props(
                        s.sub,
                        ui.truncate,
                        mobile && s.phoneSub,
                        material && s.mdSub,
                      )}
                    >
                      {row.extra}
                    </span>
                  )}
                </span>
                {row.hit && (
                  <span {...stylex.props(ui.truncate, s.resultText, mobile && s.mobileSnippet)}>
                    {highlight(row.hit)}
                  </span>
                )}
              </span>
              {row.hit && <span {...stylex.props(ui.quiet)}>L{row.hit.line}</span>}
              {row.keymap && !state.mobile ? (
                <Keys chord={row.keymap} caps />
              ) : row.chosen ? (
                <Check size={mobile ? 20 : 14} {...stylex.props(s.extra, mobile && ui.accent)} />
              ) : null}
            </button>
          </Fragment>
        ))}
        {!waiting && !choices.length && (
          <p {...stylex.props(s.blank)}>
            {mode === "search" && !query.trim()
              ? "Search by phrase, #tag, file: or path:"
              : mode === "trash" && !query
                ? "Trash is empty."
                : mode === "pins" && !query
                  ? "No pinned notes."
                  : "No matches."}
          </p>
        )}
      </div>
      {!mobile && (
        <footer {...stylex.props(s.footer)}>
          {mode === "search" && !state.mobile && (
            <span {...stylex.props(ui.quiet, ui.truncate)}>Use quotes for an exact phrase</span>
          )}
          <span {...stylex.props(ui.fill)} />
          {mode !== "commands" && mode !== "trash" && !choices[active]?.create && !state.mobile && (
            <button
              {...stylex.props(s.shortcut, s.action)}
              disabled={active < 0 || waiting}
              onClick={() => choose(choices[active], true)}
            >
              Open beside
              <Keys caps chord="Mod+Enter" />
            </button>
          )}
          <button
            {...stylex.props(s.shortcut, s.action, s.show)}
            disabled={active < 0 || waiting}
            onClick={() => choose(choices[active])}
          >
            {mode === "trash"
              ? "Restore"
              : mode === "commands"
                ? "Run"
                : choices[active]?.create
                  ? "Create"
                  : "Open"}
            {!state.mobile && <Keys caps chord="Enter" />}
          </button>
        </footer>
      )}
    </section>
  );
}
