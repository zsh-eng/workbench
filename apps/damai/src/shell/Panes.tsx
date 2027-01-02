import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import * as stylex from "@stylexjs/stylex";
import {
  ChevronDown,
  ArrowLeft,
  ArrowRight,
  FilePlus2,
  Minimize2,
  Plus,
  X,
  FolderOpen,
  ArrowUpRight,
} from "lucide-react";
import { SidebarLeft, SidebarRight, More, Magnifier } from "@workbench/workspace-icons";
import { d, t, tabMarker } from "../design/tokens.stylex";
import { Icon, Keys, ui, DocIcon, Label } from "../design/ui";
import { Note } from "../editor/Note";
import { displayName } from "../vault/records";
import {
  dockAt,
  fileIn,
  tabSuffixes,
  geometry,
  resize,
  type Box,
  type Handle,
  type Side,
  type Pane,
  type Rect,
  panes,
} from "./layout";
import type { Controller } from "./controller";
import type { State } from "./workspace";
import { NewTitle, RenameTitle } from "./Naming";
import { Move } from "./Move";
import { Asset } from "./Asset";
import { usePaneMotion } from "./paneMotion";

const fade = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
const s = stylex.create({
  stage: {
    height: "100%",
    position: "relative",
    minHeight: 0,
    overflow: "hidden",
    backgroundColor: t.canvas,
  },
  pane: {
    position: "absolute",
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
    backgroundColor: t.canvas,
  },
  insetMedia: { paddingTop: "var(--chrome-top)", paddingBottom: "var(--chrome-bottom)" },
  content: { minHeight: 0, minWidth: 0, flexGrow: 1, overflow: "hidden" },
  title: {
    display: "flex",
    alignItems: "center",
    height: d.top,
    paddingInline: 9,
    flexShrink: 0,
    gap: 2,
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  splitTitle: {
    height: 36,
    "@media(pointer:coarse)": { height: d.top },
  },
  inactiveTitle: { backgroundColor: t.panel },
  // Paint inside the leaf. Neither a neighbouring pane nor the window
  // edge can clip the stroke, and focus never changes the editor measure.
  focusedPane: {
    "::after": {
      content: '""',
      position: "absolute",
      inset: 0,
      pointerEvents: "none",
      zIndex: 5,
      borderStyle: "solid",
      borderWidth: 1,
      borderColor: t.ring,
      "@media (forced-colors:active)": { borderWidth: 2, borderColor: "Highlight" },
    },
  },
  shoulder: { display: "flex", alignItems: "center", gap: 2, flexShrink: 0, width: 60 },
  end: { justifyContent: "flex-end" },
  fitControls: { width: "auto" },
  slim: { width: 29 },
  trio: { width: 89 },
  tabs: {
    display: "flex",
    alignItems: "stretch",
    flexGrow: 1,
    minWidth: 0,
    overflowX: "auto",
    height: "100%",
    scrollbarWidth: "none",
    gap: 1,
  },
  tab: {
    display: "flex",
    alignItems: "center",
    paddingInlineStart: 8,
    paddingInlineEnd: 5,
    paddingBlock: 0,
    gap: 4,
    flex: "0 1 auto",
    minWidth: 96,
    maxWidth: 207,
    height: 31,
    alignSelf: "center",
    fontSize: "12.5px",
    fontWeight: 470,
    borderRadius: d.m,
    backgroundColor: { default: "transparent", ":hover": t.hover },
    color: t.muted,
    whiteSpace: "nowrap",
  },
  current: {
    backgroundColor: { default: t.hover, ":hover": t.hover },
    boxShadow: "none",
    color: t.ink,
  },
  singleTab: {
    fontSize: d.ui,
    backgroundColor: "transparent",
    color: t.ink,
    boxShadow: "none",
    paddingInline: 5,
    maxWidth: 420,
    flex: "1 1 230px",
  },
  activeIcon: { color: t.muted, flexShrink: 0 },
  ordinal: { flexShrink: 0, color: t.muted, fontSize: "11px", fontVariantNumeric: "tabular-nums" },
  named: { display: "flex", alignItems: "baseline", minWidth: 0, gap: 4 },
  numberTab: { minWidth: 127, gap: 3 },
  close: {
    height: 18,
    width: 18,
    borderRadius: 4,
    justifyContent: "center",
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
    color: t.faint,
    backgroundColor: { default: "transparent", ":hover": t.hover },
    opacity: { default: 0.65, ":hover": 1 },
  },
  idleClose: {
    opacity: {
      default: 0.65,
      "@media (hover: hover) and (pointer: fine)": {
        default: 0,
        [stylex.when.ancestor(":hover", tabMarker)]: 0.75,
        [stylex.when.ancestor(":focus-visible", tabMarker)]: 0.75,
        ":hover": 1,
      },
    },
  },
  plus: { alignSelf: "center", marginInlineStart: 2 },
  caption: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: 0,
    paddingInline: 20,
  },
  tabsKey: {
    width: 20,
    height: 26,
    marginInlineEnd: -20,
    flexShrink: 0,
    display: "grid",
    placeItems: "center",
    color: { default: t.faint, ":hover": t.ink },
    borderRadius: d.s,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  crumb: {
    display: "flex",
    minWidth: 0,
    alignItems: "center",
    justifyContent: "center",
    fontSize: "13px",
    fontWeight: 450,
    letterSpacing: "-.01em",
    lineHeight: "27px",
    maxWidth: "100%",
    cursor: "text",
    paddingInline: 3,
    color: { default: t.faint, ":hover": t.ink },
  },
  activeTitle: { color: { default: t.muted, ":hover": t.ink } },
  handle: {
    position: "absolute",
    zIndex: 8,
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    touchAction: "none",
    outlineStyle: "none",
    ":focus-visible": { outline: "2px solid var(--accent)", outlineOffset: -2 },
    userSelect: "none",
    "::after": {
      content: '""',
      backgroundColor: t.border,
      "@media (forced-colors:active)": { backgroundColor: "CanvasText" },
      transitionProperty: "background-color,transform",
      transitionDuration: d.instant,
    },
  },
  x: {
    width: 11,
    cursor: "col-resize",
    transform: "translateX(-5px)",
    "::after": { width: 1, height: "100%" },
  },
  y: {
    height: 11,
    cursor: "row-resize",
    transform: "translateY(-5px)",
    "::after": { height: 1, width: "100%" },
  },
  hotX: { "::after": { transform: "scaleX(3)", backgroundColor: t.ring } },
  hotY: { "::after": { transform: "scaleY(3)", backgroundColor: t.ring } },
  dock: {
    position: "absolute",
    pointerEvents: "none",
    inset: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: t.ring,
    backgroundColor: t.accentSoft,
    zIndex: 4,
    animationName: fade,
    animationDuration: "85ms",
  },
  left: { right: "50%" },
  right: { left: "50%" },
  up: { bottom: "50%" },
  down: { top: "50%" },
  empty: {
    maxWidth: 290,
    width: "100%",
    marginInline: "auto",
    gap: 3,
    alignContent: "center",
    justifyContent: "stretch",
  },
  emptyHead: {
    fontSize: 20,
    fontWeight: 600,
    letterSpacing: "-.035em",
    color: t.ink,
    textAlign: "left",
    paddingInline: 8,
    paddingBottom: 14,
  },
  emptyItem: { fontSize: d.ui, color: t.muted, minHeight: 36 },
  focusExit: {
    position: "absolute",
    top: 8,
    right: 12,
    zIndex: 3,
    color: t.faint,
    opacity: { default: 0.34, ":hover": 1, ":focus-visible": 1 },
  },
});
export const tabMime = "application/x-damai-tab";
export function dragTab(e: DragEvent, file: string, pane?: string) {
  e.dataTransfer.setData(tabMime, JSON.stringify({ pane: pane ?? "", file }));
  e.dataTransfer.effectAllowed = pane ? "copyMove" : "copy";
}
function readTab(e: DragEvent) {
  try {
    const { pane, file } = JSON.parse(e.dataTransfer.getData(tabMime));
    if (typeof pane === "string" && typeof file === "string") return { pane, file };
  } catch {
    /* ignore unknown drag */
  }
}
function handleDrop(c: Controller, pane: string, e: DragEvent, side?: Side, before?: string) {
  const row = readTab(e);
  if (!row) return;
  e.preventDefault();
  e.stopPropagation();
  c.drop(row.pane, pane, row.file, side, !row.pane || e.altKey, before);
}

function Empty({ c }: { c: Controller }) {
  return (
    <div {...stylex.props(ui.empty, s.empty)}>
      <h1 {...stylex.props(s.emptyHead)}>{c.w.profile.name}</h1>
      {(
        [
          ["note.new", "New note", FilePlus2],
          ["view.quickOpen", "Quick open", Magnifier],
          ["vault.import", "Import folder", FolderOpen],
          ["view.commands", "Commands", ArrowUpRight],
        ] as const
      ).map(([id, name, Symbol]) => {
        const key = String(id);
        return (
          <button key={key} {...stylex.props(ui.listItem, s.emptyItem)} onClick={() => c.run(key)}>
            <Symbol size={16} />
            <Label>{String(name)}</Label>
            <Keys chord={c.key(key)} />
          </button>
        );
      })}
    </div>
  );
}
function Tabs({ c, pane, compact }: { c: Controller; pane: Pane; compact: boolean }) {
  const scroll = useRef<HTMLDivElement>(null);
  const suffixes = tabSuffixes(pane);
  useLayoutEffect(() => {
    const active = scroll.current?.querySelector("[aria-selected=true]") as HTMLElement | undefined;
    if (active && scroll.current) {
      const el = scroll.current;
      const l = active.offsetLeft - el.offsetLeft,
        r = l + active.offsetWidth;
      if (l < el.scrollLeft) el.scrollLeft = l;
      else if (r > el.scrollLeft + el.clientWidth) el.scrollLeft = r - el.clientWidth;
    }
  }, [pane.current, pane.tabs]);
  return (
    <div
      {...stylex.props(s.tabs)}
      ref={scroll}
      role="tablist"
      aria-label="Open files"
      onWheel={(e) => {
        if (e.deltaY && !e.deltaX) e.currentTarget.scrollLeft += e.deltaY;
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(tabMime)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        const target = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
        handleDrop(c, pane.id, e, undefined, target?.dataset.tab);
      }}
    >
      {pane.tabs.map(({ id, file }) => {
        const info = c.w.entry(file);
        if (!info || info.deleted) return null;
        const title = displayName(info.path);
        const suffix = suffixes.get(id);
        const label = title + (suffix ?? "");
        const chosen = id === pane.current;
        return (
          <button
            type="button"
            role="tab"
            key={id}
            data-tab={id}
            draggable
            aria-selected={chosen}
            aria-label={label}
            tabIndex={chosen ? 0 : -1}
            title={info.path}
            {...stylex.props(
              tabMarker,
              s.tab,
              chosen && s.current,
              compact && s.singleTab,
              !!suffix && s.numberTab,
            )}
            onDragStart={(e) => dragTab(e, id, pane.id)}
            onClick={() => c.selectTab(id, pane.id)}
            onAuxClick={(e) => {
              if (e.button === 1) c.closeTab(id, pane.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              c.w.layer({
                type: "actions",
                kind: "file",
                id: file,
                at: { x: e.clientX, y: e.clientY },
              });
            }}
            onKeyDown={(e) => {
              if (e.key === "Delete") c.closeTab(id, pane.id);
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                c.focus(pane.id);
                c.nextTab(e.key === "ArrowRight" ? 1 : -1);
                requestAnimationFrame(() =>
                  scroll.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus(),
                );
              }
            }}
          >
            {(compact || info.kind !== "note") && (
              <span {...stylex.props(s.activeIcon)}>
                <DocIcon path={info.path} size={14} />
              </span>
            )}
            <span {...stylex.props(s.named)}>
              <span {...stylex.props(ui.truncate)}>{title}</span>
              {suffix && (
                <span aria-hidden="true" {...stylex.props(s.ordinal)}>
                  {suffix}
                </span>
              )}
            </span>
            {!compact && (
              <span
                {...stylex.props(s.close, !chosen && s.idleClose)}
                data-close-tab
                data-hint="Close tab"
                onClick={(e) => {
                  e.stopPropagation();
                  c.closeTab(id, pane.id);
                }}
              >
                <X size={13} />
              </span>
            )}
          </button>
        );
      })}
      {!compact && (
        <Icon label="New note" xstyle={s.plus} icon={Plus} onClick={() => c.run("note.new")} />
      )}
    </div>
  );
}
export function anchor(button: HTMLElement, align: "left" | "right" = "right") {
  const r = button.getBoundingClientRect();
  return { button, x: align === "right" ? r.right - 226 : r.left, y: r.bottom + 5 };
}
type PaneProps = {
  c: Controller;
  box: Box;
  state: State;
  leading: boolean;
  last: boolean;
};
// Keep the title centered whether history and pane actions are available or
// not. Resizing only changes the controls at these discrete width bands.
const Title = memo(function Title({
  c,
  pane,
  state,
  leading,
  last,
  band,
}: Omit<PaneProps, "box"> & { pane: Pane; band: number }) {
  const { layout, sidebar } = state;
  const entry = c.w.entry(fileIn(pane));
  const title = entry ? displayName(entry.path) + (tabSuffixes(pane).get(pane.current) ?? "") : "";
  const side = leading && !sidebar.open && !state.vaultSearch;
  const split = layout.root.type === "split" && !layout.zoomed;
  const arrows = band === 2;
  const wide = arrows && side;
  const narrow = band === 0;
  const focused = layout.focused === pane.id;
  return (
    <div
      data-hints=""
      {...stylex.props(s.title, split && s.splitTitle, split && !focused && s.inactiveTitle)}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget && layout.root.type === "split") c.zoom();
      }}
    >
      <div
        {...stylex.props(
          s.shoulder,
          narrow && s.slim,
          wide && s.trio,
          sidebar.tabBar && s.fitControls,
        )}
      >
        {side && (
          <Icon
            label="Show sidebar"
            data-workspace-toggle=""
            onMouseDown={(e) => e.preventDefault()}
            icon={SidebarLeft}
            onClick={() => c.run("view.sidebar")}
            shortcut={c.key("view.sidebar")}
          />
        )}
        {arrows && (
          <>
            <Icon
              label="Back"
              icon={ArrowLeft}
              disabled={!pane.back.length && !c.w.provisional.has(entry?.id ?? "")}
              onClick={() => c.travel("back")}
              shortcut={c.key("history.back")}
            />
            <Icon
              label="Forward"
              icon={ArrowRight}
              disabled={!pane.forward.length}
              onClick={() => c.travel("forward")}
              shortcut={c.key("history.forward")}
            />
          </>
        )}
      </div>
      {state.naming?.pane === pane.id && state.naming.kind === "rename" ? (
        <RenameTitle key={state.naming.entry.id} c={c} naming={state.naming} />
      ) : entry && c.w.hasNewTitle(entry.id) ? (
        <NewTitle key={entry.id} c={c} entry={entry} />
      ) : sidebar.tabBar && pane.tabs.length > 0 ? (
        <Tabs c={c} pane={pane} compact={pane.tabs.length < 2} />
      ) : (
        <div {...stylex.props(ui.fill, s.caption)}>
          {entry && (
            <>
              <button
                {...stylex.props(s.crumb, focused && s.activeTitle)}
                data-hint={entry.path}
                aria-label={"Rename " + title}
                draggable
                onDragStart={(e) => dragTab(e, pane.current, pane.id)}
                onAuxClick={(e) => {
                  if (e.button === 1) c.closeTab(pane.current, pane.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  c.w.layer({
                    type: "actions",
                    kind: "file",
                    id: entry.id,
                    at: { x: e.clientX, y: e.clientY },
                  });
                }}
                onClick={() => c.ask("rename", entry)}
              >
                <span {...stylex.props(ui.truncate)}>{title}</span>
              </button>
              <button
                {...stylex.props(s.tabsKey)}
                aria-label={"Open tabs, " + title}
                data-hint="Open tabs"
                onClick={() => c.run("view.tabs")}
              >
                <ChevronDown size={13} aria-hidden />
              </button>
            </>
          )}
        </div>
      )}
      <div
        {...stylex.props(
          s.shoulder,
          s.end,
          narrow && s.slim,
          wide && s.trio,
          sidebar.tabBar && s.fitControls,
        )}
      >
        {layout.zoomed && !narrow && (
          <Icon label="Restore panes" icon={Minimize2} onClick={() => c.zoom()} />
        )}
        <Icon
          label="Pane actions"
          icon={More}
          size={17}
          aria-haspopup="menu"
          onClick={(e) =>
            c.w.layer({ type: "actions", kind: "more", id: entry?.id, at: anchor(e.currentTarget) })
          }
        />
        {last && !layout.zoomed && !narrow && (
          <Icon
            label="Note details"
            data-workspace-toggle=""
            onMouseDown={(e) => e.preventDefault()}
            aria-expanded={state.width >= 960 ? sidebar.right : state.drawer === "right"}
            icon={SidebarRight}
            onClick={() => c.run("view.inspector")}
            shortcut={c.key("view.inspector")}
            xstyle={sidebar.right && state.width >= 960 && ui.selected}
          />
        )}
      </div>
    </div>
  );
});
const MemoNote = memo(Note);
function Leaf(props: PaneProps) {
  const {
    c,
    box: { rect, pane },
    state,
  } = props;
  const [dock, setDock] = useState<Side | "center">();
  const entry = c.w.entry(fileIn(pane));
  const focused = state.layout.focused === pane.id;
  const current =
    focused &&
    !state.mobile &&
    !state.zen &&
    state.layout.root.type === "split" &&
    !state.layout.zoomed;
  const activate = ({ target }: React.SyntheticEvent) => {
    // The two outer rail toggles belong to the workspace. Pointer capture
    // and keyboard focus both run before click, including on the SVG paths.
    if (focused || (target instanceof Element && target.closest("[data-workspace-toggle]"))) return;
    c.focus(pane.id);
  };
  return (
    <section
      {...stylex.props(s.pane, current && s.focusedPane)}
      style={place(rect)}
      aria-label={entry?.path ?? "Empty pane"}
      data-pane={pane.id}
      data-focused={focused || undefined}
      aria-current={current || undefined}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(tabMime)) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setDock(dockAt(e.clientX - r.x, e.clientY - r.y, r.width, r.height) ?? "center");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDock(undefined);
      }}
      onDrop={(e) => {
        handleDrop(c, pane.id, e, dock === "center" ? undefined : dock);
        setDock(undefined);
      }}
      onDragEnd={() => setDock(undefined)}
    >
      {state.naming?.pane === pane.id && state.naming.kind === "move" && (
        <Move key={state.naming.entry.id} c={c} naming={state.naming} />
      )}
      {state.zen ? (
        <Icon
          icon={Minimize2}
          label="Leave focus mode"
          xstyle={s.focusExit}
          onClick={() => c.run("view.focus")}
        />
      ) : (
        !state.mobile && (
          <Title
            c={c}
            state={state}
            pane={pane}
            leading={props.leading}
            last={props.last}
            band={rect.w <= 335 ? 0 : rect.w < 433 ? 1 : 2}
          />
        )
      )}
      <div
        data-pane-surface={pane.id}
        tabIndex={-1}
        {...stylex.props(
          s.content,
          state.mobile && !state.zen && entry?.kind !== "note" && s.insetMedia,
        )}
      >
        {!entry || entry.deleted ? (
          <Empty c={c} />
        ) : entry.kind === "note" ? (
          <MemoNote
            c={c}
            key={pane.current}
            tab={pane.current}
            file={entry.id}
            pane={pane.id}
            settings={state.settings}
          />
        ) : (
          <Asset key={pane.current} entry={entry} c={c} pane={pane.id} tab={pane.current} />
        )}
      </div>
      {dock && <div {...stylex.props(s.dock, dock !== "center" && s[dock])} />}
    </section>
  );
}
export function place({ x, y, w, h }: Rect) {
  return { left: x, top: y, width: w, height: h };
}
export function Divider({
  x,
  label,
  id,
  style,
  value,
  onChange,
  start,
  onFinish,
  onReset,
}: {
  x: boolean;
  label: string;
  id: string;
  style: React.CSSProperties;
  value: number;
  onChange: (v: number, relative: boolean, released?: boolean) => void;
  start: number;
  onFinish?: () => void;
  onReset: () => void;
}) {
  const [hover, hot] = useState(false),
    [held, setHeld] = useState(false);
  const drag = useRef<{ at: number; start: number; pointer: number } | null>(null);
  const release = () => {
    if (!drag.current) return;
    drag.current = null;
    delete document.body.dataset.divider;
  };
  // A responsive layout change can remove the handle before capture ends.
  useLayoutEffect(() => release, []);
  const end = (event: ReactPointerEvent) => {
    if (event.pointerId !== drag.current?.pointer) return;
    release();
    onFinish?.();
    setHeld(false);
  };
  const update = (e: ReactPointerEvent) => {
    if (drag.current?.pointer !== e.pointerId) return;
    const offset = (x ? e.clientX : e.clientY) - drag.current.at;
    // A constrained divider may be far from the stored ratio. A click
    // or a return to the start must leave that ratio untouched.
    if (offset === 0 && e.type === "pointerup") return;
    onChange(drag.current.start + offset, true, e.type === "pointerup");
  };
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={x ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      data-handle={id}
      tabIndex={0}
      {...stylex.props(s.handle, x ? s.x : s.y, (hover || held) && (x ? s.hotX : s.hotY))}
      style={style}
      onDoubleClick={onReset}
      onMouseEnter={() => hot(true)}
      onMouseLeave={() => hot(false)}
      onFocus={() => hot(true)}
      onBlur={() => hot(false)}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary || document.body.dataset.divider) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { at: x ? e.clientX : e.clientY, start, pointer: e.pointerId };
        document.body.dataset.divider = x ? "x" : "y";
        setHeld(true);
      }}
      onPointerMove={update}
      onPointerUp={(e) => {
        update(e);
        end(e);
      }}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          onReset();
          return;
        }
        const up = e.key === (x ? "ArrowRight" : "ArrowDown");
        if (up || e.key === (x ? "ArrowLeft" : "ArrowUp")) {
          e.preventDefault();
          onChange(value + (up ? 1 : -1) * (e.shiftKey ? 10 : 3), false);
        }
      }}
    />
  );
}
type DragSize = { id: string; ratio: number };
function Rule({
  handle,
  c,
  preview,
}: {
  handle: Handle;
  c: Controller;
  preview: (change?: DragSize) => void;
}) {
  const { node, rect, at } = handle,
    x = node.axis === "x";
  const percent = ((at - (x ? rect.x : rect.y)) * 100) / Math.max(1, (x ? rect.w : rect.h) - 1);
  return (
    <Divider
      start={at - (x ? rect.x : rect.y)}
      onFinish={() => preview()}
      x={x}
      label={x ? "Resize columns" : "Resize rows"}
      id={node.id}
      value={percent}
      style={
        x ? { left: at, top: rect.y, height: rect.h } : { left: rect.x, top: at, width: rect.w }
      }
      onReset={() => c.w.update({ layout: resize(c.w.state.layout, node.id, 0.5) })}
      onChange={(v, pixels, released) => {
        const length = Math.max(1, (x ? rect.w : rect.h) - 1);
        const ratio = pixels ? v / length : v / 100;
        if (pixels && !released) {
          preview({ id: node.id, ratio });
          return;
        }
        preview();
        // A fixed percentage stopped the divider for 37 px in a typical
        // window. Follow the pointer exactly; offer a 4px detent on release.
        const snap = pixels ? 4 / length : undefined;
        const prev = c.w.state.layout;
        const layout = resize(prev, node.id, ratio, snap);
        if (layout !== prev) c.w.update({ layout });
      }}
    />
  );
}

export function Panes({
  c,
  state,
  size,
  resizing,
}: {
  c: Controller;
  state: State;
  size: { w: number; h: number };
  resizing: boolean;
}) {
  const single = state.mobile || state.zen;
  // Geometry belongs to this window until release. Persist the new ratio
  // once, and keep the vault, search, and chrome out of every pointermove.
  const [drag, preview] = useState<DragSize>();
  const layout = drag ? resize(state.layout, drag.id, drag.ratio, 0) : state.layout;
  const { boxes, handles } = geometry(layout, size.w, size.h, single);
  // Hiding a split can remove the captured handle before pointerup.
  if (drag && !handles.some((handle) => handle.node.id === drag.id)) preview(undefined);
  useLayoutEffect(() => {
    c.setBoxes(boxes);
  }, [boxes, c]);
  const stage = usePaneMotion(c, {
    boxes,
    ...size,
    focused: state.layout.focused,
    dragging: !!drag || resizing,
    single,
    overlay: !!state.layer,
  });
  return (
    <main
      ref={stage}
      {...stylex.props(s.stage, ui.fill)}
      aria-label="Workspace"
      data-resizing={drag || resizing ? true : undefined}
      data-panes={panes(state.layout.root).length}
    >
      {size.w > 0 &&
        size.h > 0 &&
        boxes.map((box) => (
          <Leaf
            key={box.pane.id}
            box={box}
            c={c}
            state={state}
            leading={box.rect.x === 0 && box.rect.y === 0}
            last={box.rect.x + box.rect.w === size.w && box.rect.y === 0}
          />
        ))}
      {handles.map((h) => (
        <Rule key={h.node.id} c={c} handle={h} preview={preview} />
      ))}
    </main>
  );
}
