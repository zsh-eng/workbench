import {
  memo,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import * as stylex from "@stylexjs/stylex";
import { BookOpen, ChevronDown, ChevronRight, FolderInput, MessageCircle, X } from "lucide-react";
import { usePluginEnabled } from "../pluginPreferences";
import { SidebarLeft, Magnifier } from "@workbench/workspace-icons";
import { t, d } from "../design/tokens.stylex";
import { Icon, ui, Label } from "../design/ui";
import { TouchKey } from "../design/TouchKey";
import { android, composingKey } from "../design/platform";
import type { State } from "./workspace";
import type { Controller } from "./controller";
import { flatten, matchName, type Row } from "./tree";
import { VaultSearch } from "./VaultSearch";
import { directory } from "../vault/records";
import { anchor, dragTab } from "./Panes";

const s = stylex.create({
  pane: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
    backgroundColor: t.panel,
    color: t.ink,
    position: "relative",
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  header: {
    height: d.top,
    paddingInlineStart: 13,
    paddingInlineEnd: 11,
    flexShrink: 0,
    gap: 3,
    marginBottom: 4,
  },
  profile: {
    gap: 5,
    paddingInline: 6,
    paddingBlock: 5,
    borderRadius: d.s,
    maxWidth: "calc(100% - 65px)",
    fontSize: "13.5px",
    fontWeight: 600,
    letterSpacing: "-.018em",
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  alert: { backgroundColor: t.danger, width: 6, height: 6, borderRadius: 6, flexShrink: 0 },
  gap: { flexGrow: 1, minWidth: 2 },
  files: {
    position: "relative",
    minHeight: 0,
    flexGrow: 1,
    overflowY: "auto",
    overscrollBehavior: "contain",
    overflowAnchor: "none",
    paddingInline: 9,
    scrollbarWidth: "none",
    paddingTop: 1,
    paddingBottom: 14,
    outlineStyle: "none",
    "--tree-cursor": { default: "none", ":focus-within": "inset 0 0 0 1.5px var(--ring)" },
  },
  grid: { position: "absolute", insetInline: 0, top: 0 },
  item: {
    display: "flex",
    alignItems: "center",
    width: "100%",
    borderRadius: d.s,
    paddingInlineEnd: 8,
    fontSize: "13.5px",
    lineHeight: 1.3,
    fontWeight: 400,
    letterSpacing: "-.01em",
    color: { default: t.muted, ":hover": t.ink },
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
  },
  journal: {
    marginInline: 9,
    width: "auto",
    paddingInlineStart: 9,
    height: 31,
    flexShrink: 0,
    gap: 6,
    marginBottom: 10,
    color: t.ink,
  },
  grouped: { marginBottom: 1 },
  shortcuts: {
    display: "flex",
    flexDirection: "column",
    maxHeight: "35%",
    flexShrink: 0,
    overflowY: "auto",
    marginBottom: 10,
    scrollbarWidth: "thin",
  },
  folder: { color: t.ink },
  caret: { display: "inline-flex", width: 20, color: t.quiet, alignItems: "center", flexShrink: 0 },
  cursor: { boxShadow: "var(--tree-cursor)" },
  selected: {
    backgroundColor: { default: t.chosen, ":hover": t.chosen },
    color: t.ink,
    fontWeight: 500,
  },
  phoneHeader: { height: 66, paddingInlineStart: 20, paddingInlineEnd: 8, gap: 0, marginBottom: 2 },
  phoneProfile: {
    paddingInline: 0,
    gap: 6,
    height: 48,
    maxWidth: "calc(100% - 98px)",
    fontSize: "22px",
    letterSpacing: "-.037em",
    fontWeight: 650,
  },
  materialProfile: { letterSpacing: "0", fontWeight: 510 },
  phoneArea: { paddingInline: 10, touchAction: "pan-y" },
  phoneRow: {
    fontSize: "16px",
    letterSpacing: "-.016em",
    fontWeight: 400,
    borderRadius: 13,
    paddingInlineEnd: 12,
    minHeight: 46,
  },
  materialRow: { borderRadius: 28, fontSize: "15px", letterSpacing: ".006em", minHeight: 52 },
  phoneSelected: {
    backgroundColor: { default: t.accentSoft, ":hover": t.accentSoft },
    color: t.accent,
    fontWeight: 560,
  },
  nofiles: { paddingInline: 9, marginTop: 2, gap: 10, color: t.muted },
});
// File actions belong to the notes workspace even when Journal is in front.
function showNotes(c: Controller) {
  if (c.w.state.guide) c.w.update({ guide: undefined });
  if (c.w.state.journal) c.run("journal.notes");
  return !c.w.state.journal;
}

function openFile(c: Controller, file: string, beside: boolean) {
  if (!showNotes(c)) return;
  c.open(file, { side: beside ? "right" : undefined });
}

type Target = { row: Row; index: number };
// During a flick, only rows entering or leaving the window change. Keep
// their neighbors' labels, event handlers and style props stable.
const FileRow = memo(function FileRow({
  c,
  row,
  index,
  mobile,
  size,
  marked,
  selected,
  open,
  choose,
  onToggle,
}: Target & {
  c: Controller;
  mobile: boolean;
  size: number;
  marked: boolean;
  selected: boolean;
  open: boolean;
  choose: (target: Target) => void;
  onToggle?: () => void;
}) {
  const { file, name, path, depth } = row;
  const material = android && mobile;
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <button
      id={"file-row-" + index}
      role="treeitem"
      aria-level={depth + 1}
      aria-posinset={row.position}
      aria-setsize={row.siblings}
      aria-expanded={file ? undefined : open}
      aria-selected={file ? selected : undefined}
      tabIndex={-1}
      draggable={!mobile && !!file}
      title={path}
      data-path={path}
      {...stylex.props(
        s.item,
        !file && s.folder,
        mobile && s.phoneRow,
        material && s.materialRow,
        selected && s.selected,
        selected && mobile && !material && s.phoneSelected,
        marked && s.cursor,
      )}
      style={{
        height: size,
        paddingInlineStart:
          (mobile ? 12 : 9) + Math.min(7, depth) * (mobile ? 18 : 16) + (file ? 20 : 0),
      }}
      onDragStart={(e) => {
        if (file) dragTab(e, file);
      }}
      onMouseDown={(e) => {
        if (!file && e.button === 0) e.preventDefault();
      }}
      onClick={(e) => {
        if (file) openFile(c, file, e.metaKey || e.ctrlKey);
        else onToggle?.();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!mobile && e.currentTarget.closest('[role="tree"]')?.contains(document.activeElement))
          choose({ row, index });
        if (!showNotes(c)) return;
        c.w.layer({
          type: "actions",
          kind: file ? "file" : "folder",
          path,
          id: file,
          at: { x: e.clientX, y: e.clientY },
        });
      }}
    >
      {!file && (
        <span {...stylex.props(s.caret)}>
          <Arrow size={mobile ? 15 : 13} strokeWidth={mobile ? 2.1 : 1.85} aria-hidden />
        </span>
      )}
      <Label>{name}</Label>
    </button>
  );
});
function Files({ c, state }: { c: Controller; state: State }) {
  const host = useRef<HTMLDivElement>(null),
    load = state.topology;
  const { expanded } = state.sidebar;
  const active = c.w.active;
  const listing = c.w.fileTree(load);
  const nodes = useMemo(() => flatten(listing, expanded), [listing, expanded]);
  const visible = useMemo(() => new Set(expanded), [expanded]);
  const [mark, choose] = useState<Target>();
  const typed = useRef({ prefix: "", at: 0 });
  const cursor = useMemo(() => {
    if (!mark) return -1;
    const { row, index } = mark;
    // Keyboard steps take the fast path. A folder change, move or import
    // can put a different file under the same index.
    if (nodes[index] === row) return index;
    const found = nodes.findIndex((n) =>
      row.file ? n.file === row.file : !n.file && n.path === row.path,
    );
    if (found >= 0) return found;
    const parent = nodes.findIndex(
      (n) => !n.file && !visible.has(n.path) && row.path.startsWith(n.path + "/"),
    );
    return parent >= 0 ? parent : Math.min(index, nodes.length - 1);
  }, [nodes, mark, visible]);
  const mobile = state.mobile,
    material = android && mobile;
  const size = mobile ? (material ? 52 : 46) : 28;
  const position = c.w.treePosition;
  const [zone, setZone] = useState(() => ({ scroll: position.row * size, height: 700 }));
  // A compositor scroll can precede its event. Keep a full screen in
  // either direction, plus the distance we allow between updates. This
  // covers a flick immediately after a small scroll or reversal.
  const stride = Math.max(1, zone.height / 4);
  const spare = Math.ceil((zone.height + stride) / size) + 1;
  const start = Math.max(0, Math.floor(zone.scroll / size) - spare);
  const end = Math.min(nodes.length, Math.ceil((zone.scroll + zone.height) / size) + spare);
  const scrollTo = (index: number) => {
    if (index < 0 || index >= nodes.length) return;
    const el = host.current!;
    const bottom = (index + 1) * size + 1; // Include the tree's top padding.
    if (index * size < el.scrollTop) el.scrollTop = index * size;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  };
  useLayoutEffect(() => {
    const el = host.current!;
    el.scrollTop = position.row * size;
    let height = el.clientHeight;
    const measure = () => {
      // The width changes on every divider move. Re-wrap the visible text
      // in CSS without rebuilding the same list.
      if (el.clientHeight === height) return;
      height = el.clientHeight;
      setZone({ scroll: el.scrollTop, height });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, [position, size]);
  const showPath = useEffectEvent(() => {
    const el = host.current!;
    const target = position.takeReveal();
    if (target) scrollTo(nodes.findIndex((row) => row.path === target));
    // Cover large jumps and browser scroll clamping synchronously, before paint.
    if (Math.abs(zone.scroll - el.scrollTop) > size || zone.height !== el.clientHeight)
      setZone({ scroll: el.scrollTop, height: el.clientHeight });
    position.remember(el.scrollTop / size);
  });
  useLayoutEffect(() => {
    showPath();
  }, [nodes, size]);
  function expand(path: string) {
    c.w.sidebar({
      expanded: visible.has(path) ? expanded.filter((p) => p !== path) : [...expanded, path],
    });
  }
  const navigate = (index: number) => {
    if (index >= 0 && index < nodes.length) {
      choose({ row: nodes[index], index });
      scrollTo(index);
      if (index < start || index >= end) {
        const el = host.current!;
        setZone({ scroll: el.scrollTop, height: el.clientHeight });
      }
    }
  };
  return (
    <div
      {...stylex.props(s.files, mobile && s.phoneArea)}
      role="tree"
      aria-label="Vault files"
      data-tree-file={nodes[cursor]?.file ?? ""}
      data-tree-folder={nodes[cursor]?.file ? directory(nodes[cursor].path) : nodes[cursor]?.path}
      tabIndex={0}
      ref={host}
      aria-activedescendant={cursor >= start && cursor < end ? "file-row-" + cursor : undefined}
      onScroll={(e) => {
        const el = e.currentTarget;
        position.remember(el.scrollTop / size);
        const distance = Math.abs(el.scrollTop - zone.scroll);
        if (distance < stride) return;
        // Ordinary movement stays native. At the boundary update the
        // virtual rows before the browser can present another frame.
        const next = { scroll: el.scrollTop, height: el.clientHeight };
        flushSync(() => setZone(next));
      }}
      onBlur={() => {
        typed.current.prefix = "";
        // A native dialog can return focus during React's unmount, before
        // onFocus can fire. Preserve the keyboard target across that round trip.
        if (!c.w.state.layer && !c.w.state.naming) choose(undefined);
        else if (c.w.state.layer?.type !== "actions") scrollTo(cursor);
      }}
      onFocus={(e) => {
        if (e.target === e.currentTarget && cursor < 0)
          navigate(
            Math.max(
              0,
              nodes.findIndex((n) => n.file === active),
            ),
          );
      }}
      onKeyDown={(e) => {
        const row = nodes[cursor];
        if (e.metaKey || e.ctrlKey || e.altKey || composingKey(e.nativeEvent) || !row) return;
        const previous = e.timeStamp - typed.current.at < 650 ? typed.current.prefix : "";
        // A space within a name is text. At rest it activates the row.
        if ((e.key !== " " || previous) && Array.from(e.key).length === 1) {
          // Repeating the first letter cycles through matching names.
          const continuing = !!previous && previous.toLowerCase() !== e.key.toLowerCase();
          const prefix = continuing ? previous + e.key : e.key;
          typed.current = { prefix, at: e.timeStamp };
          navigate(matchName(nodes, cursor, prefix, continuing));
          e.preventDefault();
          return;
        }
        if (e.key !== "Shift") typed.current.prefix = "";
        if (e.key === "ArrowDown") navigate(cursor + 1);
        else if (e.key === "ArrowUp") navigate(cursor - 1);
        else if (e.key === "PageUp" || e.key === "PageDown") {
          const step = Math.max(1, Math.floor(e.currentTarget.clientHeight / size) - 1);
          navigate(
            Math.max(0, Math.min(nodes.length - 1, cursor + (e.key === "PageUp" ? -step : step))),
          );
        } else if (e.key === "Home") navigate(0);
        else if (e.key === "End") navigate(nodes.length - 1);
        else if (e.key === "ArrowRight" && !row.file) {
          if (visible.has(row.path)) {
            if (nodes[cursor + 1]?.depth > row.depth) navigate(cursor + 1);
          } else expand(row.path);
        } else if (e.key === "ArrowLeft") {
          if (!row.file && visible.has(row.path)) expand(row.path);
          else if (row.depth > 0)
            navigate(
              nodes.findIndex(
                (n) => !n.file && n.path === row.path.slice(0, row.path.lastIndexOf("/")),
              ),
            );
        } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
          // The wheel can move a focused row outside the mounted window.
          // Reveal it before measuring the menu anchor.
          scrollTo(cursor);
          const el = e.currentTarget;
          if (cursor < start || cursor >= end)
            flushSync(() => setZone({ scroll: el.scrollTop, height: el.clientHeight }));
          const target = el.querySelector<HTMLElement>("#file-row-" + cursor);
          if (target) {
            if (!showNotes(c)) return;
            c.w.layer({
              type: "actions",
              kind: row.file ? "file" : "folder",
              path: row.path,
              id: row.file,
              at: anchor(target, "left"),
            });
          }
        } else if (e.key === "Enter" || e.key === " ") {
          if (row.file) openFile(c, row.file, e.shiftKey);
          else expand(row.path);
        } else return;
        e.preventDefault();
      }}
    >
      {!nodes.length && (
        <button
          {...stylex.props(ui.listItem, s.nofiles, mobile && s.phoneRow, material && s.materialRow)}
          onClick={() => {
            if (!showNotes(c)) return;
            c.run("vault.import");
          }}
        >
          <FolderInput size={mobile ? 21 : 15} />
          Import folder
        </button>
      )}
      <div style={{ height: nodes.length * size, position: "relative" }}>
        <div {...stylex.props(s.grid)} style={{ transform: "translateY(" + start * size + "px)" }}>
          {nodes.slice(start, end).map((row, i) => {
            const index = start + i;
            return (
              <FileRow
                key={row.file ?? "dir:" + row.path}
                c={c}
                row={row}
                index={index}
                mobile={mobile}
                size={size}
                marked={cursor === index}
                selected={!state.journal && !!row.file && row.file === active}
                open={!row.file && visible.has(row.path)}
                choose={choose}
                onToggle={
                  row.file
                    ? undefined
                    : () => {
                        if (
                          host.current === document.activeElement &&
                          nodes[cursor]?.path.startsWith(row.path + "/")
                        )
                          navigate(index);
                        expand(row.path);
                      }
                }
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
function SyncAlert({ c }: { c: Controller }) {
  const { phase, message } = useSyncExternalStore(c.w.sync.subscribe, c.w.sync.snapshot);
  if (phase !== "error" && phase !== "locked") return null;
  return (
    <span
      {...stylex.props(s.alert)}
      role="status"
      aria-label={message || "Check sync settings"}
      title={message}
    />
  );
}

export function Sidebar({
  c,
  state,
  children,
}: {
  c: Controller;
  state: State;
  children?: React.ReactNode;
}) {
  const { mobile } = state;
  const enabled = usePluginEnabled("guides");
  const guides = enabled && !mobile ? state.guides : [];
  return (
    <aside {...stylex.props(s.pane)} aria-label="Files">
      <header {...stylex.props(ui.row, s.header, mobile && s.phoneHeader)}>
        <button
          aria-label="Vault menu"
          aria-haspopup="menu"
          {...stylex.props(
            ui.row,
            s.profile,
            mobile && s.phoneProfile,
            mobile && android && s.materialProfile,
          )}
          onClick={(e) => {
            if (!showNotes(c)) return;
            c.w.layer({ type: "actions", kind: "vault", at: anchor(e.currentTarget, "left") });
          }}
        >
          <span {...stylex.props(ui.truncate)}>{c.w.profile.name}</span>
          <ChevronDown size={mobile ? 18 : 13} {...stylex.props(ui.faint)} aria-hidden />
          <SyncAlert c={c} />
        </button>
        <span {...stylex.props(s.gap)} />
        {mobile ? (
          <>
            <TouchKey
              icon={Magnifier}
              glyph="search"
              label="Quick open"
              onClick={() => c.run("view.quickOpen")}
            />
            <TouchKey
              icon={X}
              glyph="close"
              label="Hide sidebar"
              onClick={() => c.run("view.sidebar")}
            />
          </>
        ) : (
          <>
            <Icon
              label="Quick open"
              size={15}
              icon={Magnifier}
              onClick={() => {
                if (!showNotes(c)) return;
                c.run("view.quickOpen");
              }}
              shortcut={c.key("view.quickOpen")}
            />
            <Icon
              label="Hide sidebar"
              icon={SidebarLeft}
              onClick={() => c.run("view.sidebar")}
              shortcut={c.key("view.sidebar")}
            />
          </>
        )}
      </header>
      {!mobile && c.available("journal.open") && (
        <button
          {...stylex.props(
            s.item,
            s.journal,
            !!guides.length && s.grouped,
            !!state.journal && s.selected,
          )}
          aria-current={state.journal ? "page" : undefined}
          onClick={() => c.run("journal.open")}
        >
          <MessageCircle size={15} strokeWidth={1.75} aria-hidden />
          Journal
        </button>
      )}
      {!!guides.length && (
        <div {...stylex.props(s.shortcuts)}>
          {guides.map((root) => {
            const label = root.split("/").at(-1)!;
            const duplicate = guides.some(
              (item) => item !== root && item.split("/").at(-1) === label,
            );
            return (
              <button
                key={root}
                {...stylex.props(
                  s.item,
                  s.journal,
                  s.grouped,
                  state.guide?.root === root && s.selected,
                )}
                aria-current={state.guide?.root === root ? "page" : undefined}
                onClick={() => c.openGuide(root)}
              >
                <BookOpen size={15} strokeWidth={1.7} aria-hidden />
                <span {...stylex.props(ui.truncate)}>{duplicate ? root : label}</span>
              </button>
            );
          })}
        </div>
      )}
      {children ??
        (!mobile && state.vaultSearch ? (
          <VaultSearch c={c} state={state} />
        ) : (
          <Files c={c} state={state} />
        ))}
    </aside>
  );
}
