import { desktop } from "../desktop";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import {
  Check,
  FilePlus2,
  FolderInput,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Rows2,
  Trash2,
} from "lucide-react";
import { ReportActions, TransferReport } from "./TransferReport";
import { pluginEnabled } from "../pluginPreferences";
import { Material } from "../design/Material";
import { android, type ApplePalette } from "../design/platform";
import { d, t } from "../design/tokens.stylex";
import { Keys, Label, ui } from "../design/ui";
import { profiles, type Layer as LayerType, type State } from "./workspace";
import type { Controller } from "./controller";
import { paneActions } from "./commands";
import { displayName } from "../vault/records";
import { Palette } from "./Palette";
import { Timeline } from "./Timeline";
import { Preferences } from "./Preferences";

const s = stylex.create({
  dialog: {
    position: "fixed",
    backgroundColor: t.pop,
    boxShadow: t.shadow,
    borderRadius: d.xl,
    marginInline: "auto",
    marginBlock: "auto",
    border: "none",
    padding: 0,
    outlineStyle: "none",
    maxWidth: "calc(100vw - 28px)",
    maxHeight: "calc(var(--screen,100dvh) - 32px)",
    overflow: "hidden",
    top: 0,
    bottom: 0,
    "::backdrop": { backgroundColor: t.shade, opacity: 0.6 },
  },
  timeline: {
    inset: 0,
    maxWidth: "100%",
    maxHeight: "100%",
    width: "100%",
    height: "var(--screen,100dvh)",
    margin: 0,
    borderRadius: 0,
    backgroundColor: t.canvas,
    boxShadow: "none",
    animationName: "none",
    "::backdrop": { backgroundColor: "transparent", animationName: "none" },
  },
  high: { marginTop: "min(14dvh,104px)" },
  phoneItem: { gap: 12, minHeight: 44, fontSize: "15px", borderRadius: d.m },
  iconPhone: {
    display: "inline-flex",
    justifyContent: "center",
    flexShrink: 0,
    width: 22,
  },
  menu: {
    position: "fixed",
    zIndex: 81,
    width: 226,
    maxWidth: "calc(100vw - 16px)",
    overflow: "auto",
    borderRadius: d.l,
    backgroundColor: t.pop,
    boxShadow: t.shadow,
    display: "flex",
    flexDirection: "column",
    padding: 5,
    minWidth: 0,
    overscrollBehavior: "contain",
  },
  paneMenu: { width: 256 },
  menuIcon: { color: t.muted },
  heading: {
    padding: "7px 8px 5px",
    lineHeight: "17px",
    fontSize: "11.5px",
    fontWeight: 500,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: t.faint,
  },
  item: {
    flexShrink: 0,
    paddingInline: 9,
    minHeight: 31,
    fontWeight: 430,
    "@media (forced-colors:none)": {
      ":focus-visible": { outlineStyle: "none", backgroundColor: t.chosen },
    },
    "@media(pointer:coarse)": { minHeight: 44 },
  },
  destination: {
    width: "clamp(440px,36vw,540px)",
    minHeight: 0,
    flexShrink: 0,
    backgroundColor: t.pop,
    borderLeft: "1px solid var(--border)",
    outlineStyle: "none",
    overflow: "auto",
  },
  collection: { width: "clamp(320px,28vw,440px)" },
  screen: {
    position: "fixed",
    zIndex: 25,
    insetInline: 0,
    top: "var(--keyboard-offset,0px)",
    width: "100%",
    height: "var(--screen,100dvh)",
    paddingTop: "env(safe-area-inset-top)",
    borderLeft: "none",
    backgroundColor: t.canvas,
  },
});
type Action = Extract<LayerType, { type: "actions" }>;
const menuIcons = new Map([
  ["pane.right", Columns2],
  ["pane.down", Rows2],
  ["note.trash", Trash2],
  ["back", ChevronLeft],
  ["files", FilePlus2],
  ["folder", FolderInput],
]);
function Menu({ c, menu }: { c: Controller; menu: Action }) {
  const mobile = c.w.state.mobile;
  const panel = useRef<HTMLDivElement>(null);
  const [imports, showImports] = useState(false);
  const returning = useRef(false);
  useLayoutEffect(() => {
    const node = panel.current!;
    const { button, x, y } = menu.at;
    const tree = button?.closest<HTMLElement>('[role="tree"]');
    const trigger = tree ? undefined : button;
    const target = tree ?? trigger ?? document.activeElement;
    const visual = window.visualViewport;
    const position = () => {
      const top = (visual?.offsetTop ?? 0) + 8;
      const bottom = top + (visual?.height ?? innerHeight) - 16;
      const rect = button?.isConnected && button.getBoundingClientRect();
      const left = rect ? (menu.kind === "more" ? rect.right - node.offsetWidth : rect.left) : x;
      const below = rect ? rect.bottom + 5 : y;
      const above = rect ? rect.top - 5 : y;
      const flip = bottom - below < node.scrollHeight && above - top > bottom - below;
      const available = flip ? above - top : bottom - below;
      node.style.maxHeight = Math.min(bottom - top, Math.max(144, available)) + "px";
      node.style.left = Math.max(8, Math.min(innerWidth - node.offsetWidth - 8, left)) + "px";
      node.style.top =
        Math.max(
          top,
          Math.min(bottom - node.offsetHeight, flip ? above - node.offsetHeight : below),
        ) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(node);
    trigger?.setAttribute("aria-expanded", "true");
    let restore = true;
    const dismiss = (e: Event) => {
      if (node.contains(e.target as Node) || c.w.state.layer !== menu) return;
      if (trigger?.contains(e.target as Node)) {
        // The same trigger toggles the menu. Its click must not reopen it.
        if (e.type === "click") {
          e.stopPropagation();
          c.w.layer();
        }
        return;
      }
      restore = false;
      c.w.layer();
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    document.addEventListener("click", dismiss, true);
    window.addEventListener("resize", position);
    visual?.addEventListener("resize", position);
    visual?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      trigger?.removeAttribute("aria-expanded");
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
      document.removeEventListener("click", dismiss, true);
      window.removeEventListener("resize", position);
      visual?.removeEventListener("resize", position);
      visual?.removeEventListener("scroll", position);
      if (
        restore &&
        target instanceof HTMLElement &&
        target.isConnected &&
        (node.contains(document.activeElement) || document.activeElement === document.body)
      )
        target.focus({ preventScroll: true });
    };
  }, [c, menu]);
  useLayoutEffect(() => {
    const node = panel.current!;
    node.scrollTop = 0;
    const selector =
      returning.current && !imports ? '[aria-haspopup="menu"]' : "button:not(:disabled)";
    const item = node.querySelector<HTMLButtonElement>(selector);
    item?.focus({ preventScroll: true });
    if (returning.current && !imports) item?.scrollIntoView({ block: "nearest" });
    returning.current = imports;
  }, [menu, imports]);
  const { w } = c,
    entry = menu.id ? w.entry(menu.id) : w.current;
  function item(key: string, label: string, run: () => void, active = false, shortcut?: string) {
    // Keep diagrams for split direction, a warning for Trash, and navigation
    // cues in the import picker. Other commands share one text column.
    const Symbol = menuIcons.get(key);
    return (
      <button
        key={key}
        type="button"
        {...stylex.props(
          ui.listItem,
          s.item,
          mobile && s.phoneItem,
          key === "note.trash" && ui.danger,
        )}
        onClick={() => {
          if (key !== "imports" && key !== "back") w.layer();
          run();
        }}
        role="menuitem"
        tabIndex={-1}
        aria-haspopup={key === "imports" ? "menu" : undefined}
      >
        {Symbol &&
          (mobile ? (
            <span {...stylex.props(s.iconPhone)}>
              {android && key === "note.trash" ? (
                <Material name="delete" />
              ) : android && key === "folder" ? (
                <Material name="folder_open" />
              ) : (
                <Symbol size={20} strokeWidth={1.85} aria-hidden />
              )}
            </span>
          ) : (
            <Symbol size={15} aria-hidden {...stylex.props(key !== "note.trash" && s.menuIcon)} />
          ))}
        <Label>{label}</Label>
        {key === "imports" ? (
          <ChevronRight size={16} />
        ) : active ? (
          <Check size={mobile ? 20 : 14} />
        ) : (
          !mobile && <Keys chord={shortcut} />
        )}
      </button>
    );
  }
  const command = (id: string) => {
    if (!c.available(id)) return null;
    const cmd = c.show(id, entry);
    // Only an open, editable target has a caret for the insertion.
    if (id === "note.attach" && (entry?.id !== w.active || w.state.settings.reading)) return null;
    if (cmd.needs && (!entry || entry.deleted || (cmd.needs === "note" && entry.asset)))
      return null;
    if (
      entry &&
      w.provisional.has(entry.id) &&
      [
        "note.pin",
        "note.history",
        "note.trash",
        "note.duplicate",
        "note.export",
        "note.path",
        "note.link",
      ].includes(id)
    )
      return null;
    const name =
      mobile && id === "editor.read"
        ? w.state.settings.reading
          ? "Edit note"
          : "Read only"
        : cmd.name;
    return item(id, name, () => c.run(id, entry?.id), false, c.key(id));
  };
  const separator = <div role="separator" {...stylex.props(ui.separator)} />;
  const heading = stylex.props(s.heading, ui.truncate);
  const vaults = !desktop && menu.kind === "vault" ? profiles() : [];
  let children: ReactNode;
  if (imports) {
    children = (
      <>
        {item("back", "Back", () => showImports(false))}
        {separator}
        {item("files", "Add files", () => c.choose(false, false, menu.path))}
        {item("folder", "Import folder", () => c.choose(true, false, menu.path))}
      </>
    );
  } else
    switch (menu.kind) {
      case "vault":
        children = (
          <>
            {command("note.new")}
            {command("view.pins")}
            {command("vault.trash")}
            {!mobile && command("view.search")}
            {command("view.commands")}
            {w.state.sidebar.expanded.length > 0 && command("view.collapse")}
            {separator}
            {!w.state.transfer &&
              vaults.length > 1 &&
              vaults.length <= 6 &&
              vaults.map((p) =>
                item(
                  p.id,
                  p.name,
                  () => {
                    if (w.profile.id !== p.id) void w.switch(p).catch(w.error);
                  },
                  w.profile.id === p.id,
                ),
              )}
            {vaults.length > 6 && command("vault.switch")}
            {desktop
              ? item("open", "Open folder…", () => c.run("vault.switch"))
              : item("new", "New vault", () => c.run("vault.new"))}
            {item("imports", "Import", () => showImports(true))}
            {separator}
            {command("view.sync")}
            {command("view.settings")}
            <ReportActions c={c} menu />
          </>
        );
        break;
      case "folder":
        children = (
          <>
            <div {...heading}>{menu.path}</div>
            {item("new", "New note inside", () => c.ask("new", undefined, menu.path))}
            {!mobile &&
              menu.path &&
              pluginEnabled("guides") &&
              (w.state.guides.includes(menu.path)
                ? item("guide", "Unpin guide", () => w.pinGuide(menu.path!, false))
                : item("guide", "Pin as guide", () => {
                    w.pinGuide(menu.path!, true);
                    c.openGuide(menu.path!);
                  }))}
            {item("imports", "Import here", () => showImports(true))}
          </>
        );
        break;
      case "layout":
        children = (
          <>
            {[
              "pane.right",
              "pane.down",
              "pane.zoom",
              "pane.balance",
              "tab.duplicate",
              "pane.close",
              "pane.remove",
            ].map(command)}
          </>
        );
        break;
      default:
        if (mobile && menu.kind === "more") {
          const rows = paneActions(
            entry?.kind,
            w.state.settings.reading,
            !!entry && w.state.sidebar.pins.includes(entry.id),
          );
          children = (
            <>
              {entry && <div {...heading}>{displayName(entry.path)}</div>}
              {rows.map((group, i) => (
                <Fragment key={group[0].id}>
                  {i > 0 && separator}
                  {group.map(({ id }) => command(id))}
                </Fragment>
              ))}
            </>
          );
          break;
        }
        if (mobile) {
          children = (
            <>
              {entry && <div {...heading}>{displayName(entry.path)}</div>}
              {entry ? (
                <>
                  {command("note.pin")}
                  {command("note.rename")}
                  {command("note.move")}
                  {command("note.attach")}
                  {command("note.link")}
                  {command("note.history")}
                  {command("note.export")}
                  {separator}
                  {command("note.trash")}
                </>
              ) : (
                <>
                  {command("note.new")}
                  {command("vault.import")}
                  {command("view.settings")}
                </>
              )}
            </>
          );
          break;
        }
        children = (
          <>
            {entry && <div {...heading}>{displayName(entry.path)}</div>}
            {menu.kind === "more" && (
              <>
                {command("view.quickOpen")}
                {command("view.search")}
                {command("note.new")}
                {command("editor.find")}
                {separator}
                {command("editor.live")}
                {command("editor.read")}
                {command("view.focus")}
                {command("view.inspector")}
                {separator}
              </>
            )}
            {command("pane.right")}
            {command("pane.down")}
            {menu.kind === "more" && w.state.layout.root.type === "split" && (
              <>
                {command("pane.zoom")}
                {command("pane.balance")}
                {command("pane.remove")}
              </>
            )}
            {menu.kind === "more" && entry && command("tab.duplicate")}
            {menu.kind === "more" && command("pane.close")}
            {entry && (
              <>
                {separator}
                {command("note.pin")}
                {command("note.rename")}
                {command("note.move")}
                {menu.kind === "file" && (
                  <>
                    {command("note.duplicate")}
                    {command("note.path")}
                  </>
                )}
                {command("note.link")}
                {command("note.attach")}
                {command("note.history")}
                {command("note.export")}
                {separator}
                {command("note.trash")}
              </>
            )}
          </>
        );
    }
  return (
    <div
      ref={panel}
      role="menu"
      id="workspace-menu"
      aria-label={imports ? "Import" : "Actions"}
      {...stylex.props(s.menu, !mobile && menu.kind === "more" && s.paneMenu)}
      onKeyDown={(e) => {
        if (e.key === "Tab") {
          c.dismiss();
          return;
        }
        if (imports && e.key === "ArrowLeft") {
          showImports(false);
          e.preventDefault();
          return;
        }
        if (e.key === "ArrowRight" && document.activeElement?.matches('[aria-haspopup="menu"]')) {
          showImports(true);
          e.preventDefault();
          return;
        }
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
        const rows = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
        );
        const i = rows.findIndex((r) => r === document.activeElement),
          n = rows.length;
        rows[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : (i + n + (e.key === "ArrowUp" ? -1 : 1)) % n
        ]?.focus();
        e.preventDefault();
      }}
    >
      {children}
    </div>
  );
}

type Surface = Exclude<LayerType, { type: "image" | "actions" }>;
type Props = {
  c: Controller;
  state: State;
  native?: ApplePalette;
  fallback: () => void;
};
export function destination(state: State) {
  const { layer, mobile } = state;
  if (layer?.type === "preferences" || layer?.type === "prompt" || layer?.type === "report")
    return true;
  return layer?.type === "palette" && (mobile || ["pins", "tabs", "trash"].includes(layer.mode));
}

export function Layers({ c, state, native, fallback }: Props) {
  const { layer } = state;
  const report = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (layer?.type === "report") report.current?.querySelector("button")?.focus();
  }, [layer]);
  if (!layer || layer.type === "image") return null;
  if (layer.type === "actions") return <Menu c={c} menu={layer} />;
  if (layer.type === "palette" && native)
    return (
      <Palette
        key={layer.invocation}
        c={c}
        state={state}
        mode={layer.mode}
        initial={layer.query}
        native={{ bridge: native, fallback }}
      />
    );
  if (layer.type === "timeline" || (layer.type === "palette" && !destination(state)))
    return <Dialog key={layer.type} layer={layer} c={c} state={state} />;
  const list = layer.type === "palette";
  return (
    <aside
      ref={report}
      aria-label={
        list
          ? layer.mode === "pins"
            ? "Pinned notes"
            : layer.mode === "tabs"
              ? "Open tabs"
              : layer.mode === "trash"
                ? "Trash"
                : "Quick actions"
          : layer.type === "report"
            ? "Transfers"
            : "Settings"
      }
      {...stylex.props(s.destination, list && s.collection, state.mobile && s.screen)}
    >
      {list ? (
        <Palette
          key={layer.invocation + layer.mode}
          c={c}
          state={state}
          mode={layer.mode}
          initial={layer.query}
        />
      ) : layer.type === "report" ? (
        <TransferReport c={c} report={layer.report} />
      ) : (
        <Preferences c={c} state={state} page={layer.type === "prompt" ? "vault" : layer.page} />
      )}
    </aside>
  );
}

// Desktop keyboard pickers and the immersive history viewer own focus until dismissed.
function Dialog({
  layer,
  c,
  state,
}: Pick<Props, "c" | "state"> & {
  layer: Extract<Surface, { type: "timeline" | "palette" }>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={layer.type === "timeline" ? "Version history" : "Quick actions"}
      {...stylex.props(s.dialog, layer.type === "timeline" ? s.timeline : s.high)}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.x || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          c.dismiss();
      }}
      onCancel={(e) => {
        e.preventDefault();
        c.dismiss();
      }}
    >
      {layer.type === "palette" ? (
        <Palette
          key={layer.invocation + layer.mode}
          c={c}
          state={state}
          mode={layer.mode}
          initial={layer.query}
        />
      ) : (
        <Timeline
          c={c}
          key={layer.id}
          id={layer.id}
          mobile={state.mobile}
          recover={layer.recover}
        />
      )}
    </dialog>
  );
}
