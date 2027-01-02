import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import * as stylex from "@stylexjs/stylex";
import {
  Check,
  FilePlus2,
  FolderInput,
  FolderPlus,
  Plus,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from "lucide-react";
import { sheetDrag, slide } from "../design/panelMotion";
import { android, type ApplePalette } from "../design/platform";
import { ActionIcon } from "../design/ActionIcon";
import { d, t } from "../design/tokens.stylex";
import { Button, Icon, Keys, Label, ui } from "../design/ui";
import { profiles, type Layer as LayerType, type State } from "./workspace";
import type { Controller } from "./controller";
import { paneActions } from "./commands";
import { displayName } from "../vault/records";
import { Palette } from "./Palette";
import { Timeline } from "./Timeline";
import { Preferences } from "./Preferences";

const enter = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(-4px) scale(.988)" },
  to: { opacity: 1, transform: "translateY(0) scale(1)" },
});
const show = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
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
    animationName: enter,
    animationTimingFunction: d.ease,
    animationDuration: d.enter,
    transformOrigin: "50% 25%",
    "::backdrop": { backgroundColor: t.shade, animationName: show, animationDuration: "120ms" },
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
  high: {
    marginTop: "min(14dvh,104px)",
    animationName: "none",
    "::backdrop": { animationName: "none", opacity: 0.6 },
  },
  floating: {
    position: "fixed",
    marginBlock: 0,
    marginInline: 0,
    right: "auto",
    bottom: "auto",
    borderRadius: d.l,
    overflow: "auto",
    width: 226,
    maxHeight: "min(80dvh,610px)",
    transformOrigin: "top left",
    animationDuration: "105ms",
    "::backdrop": { backgroundColor: "transparent" },
  },
  mobile: {
    marginBlockStart: "auto",
    marginBlockEnd: 0,
    marginInline: 0,
    insetInline: 0,
    bottom: "max(0px, calc(100dvh - var(--screen,100dvh) - var(--keyboard-offset,0px)))",
    minWidth: "100vw",
    maxWidth: "100vw",
    width: "100vw",
    maxHeight: "calc(var(--screen,100dvh) - env(safe-area-inset-top) - 14px)",
    borderRadius: "17px 17px 0 0",
    animationName: "none",
    "::backdrop": { backgroundColor: "transparent", animationName: "none" },
  },
  shade: {
    position: "fixed",
    inset: 0,
    pointerEvents: "none",
    zIndex: 80,
    backgroundColor: t.darken,
  },
  exiting: {
    display: "block",
    zIndex: 81,
    pointerEvents: "none",
  },
  actionSheet: { overflow: "auto" },
  full: { height: "calc(var(--screen,100dvh) - env(safe-area-inset-top) - 14px)" },
  handset: {
    borderTopLeftRadius: 27,
    borderTopRightRadius: 27,
    color: t.ink,
  },
  materialSheet: { backgroundColor: t.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  screen: {
    top: 0,
    bottom: "auto",
    marginTop: "var(--keyboard-offset,0px)",
    height: "var(--screen,100dvh)",
    maxHeight: "var(--screen,100dvh)",
    borderRadius: 0,
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    paddingTop: "env(safe-area-inset-top)",
    backgroundColor: t.canvas,
  },
  compactMenu: {
    paddingBottom: "max(14px,env(safe-area-inset-bottom))",
    maxHeight: "min(87dvh,calc(var(--screen,100dvh) - env(safe-area-inset-top) - 20px))",
    paddingTop: 0,
    paddingInline: 12,
  },
  materialMenu: { paddingInline: 12 },
  phoneItem: {
    gap: 16,
    minHeight: 48,
    fontSize: "16px",
    paddingInline: 14,
    letterSpacing: "-.012em",
    borderRadius: 13,
  },
  materialItem: { minHeight: 52, gap: 20, letterSpacing: ".004em", borderRadius: 26 },
  grabHit: {
    display: "flex",
    touchAction: "none",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    minHeight: 30,
  },
  grab: {
    flexShrink: 0,
    width: 36,
    marginInline: "auto",
    height: 5,
    borderRadius: 20,
    backgroundColor: t.edge,
    marginBlock: "9px 11px",
  },
  grabMd: { width: 32, height: 4, marginBlock: "15px 12px", backgroundColor: t.quiet },
  phoneHeading: {
    paddingBlock: "5px 13px",
    color: t.ink,
    fontSize: "19px",
    fontWeight: 620,
    lineHeight: "25px",
    paddingInline: 14,
    letterSpacing: "-.024em",
  },
  iconPhone: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: 24,
    color: t.ink,
  },
  sheetRule: { marginInlineStart: 53, marginInlineEnd: 10, marginBlock: 6 },
  mdRule: { marginInline: 12, marginBlock: 10 },
  menu: {
    display: "flex",
    flexDirection: "column",
    padding: 5,
    minWidth: 0,
    overscrollBehavior: "contain",
  },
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
  muted: { fontWeight: 400, color: t.muted },
  sheet: {
    display: "flex",
    flexDirection: "column",
    width: "min(430px,100vw)",
    maxHeight: "calc(var(--screen,100dvh) - 32px)",
    padding: 18,
    gap: 15,
    overflow: "auto",
  },
  title: { fontSize: d.title, fontWeight: 600, letterSpacing: "-.025em" },
  input: {
    borderRadius: d.m,
    paddingInline: 11,
    paddingBlock: 9,
    fontSize: "14px",
  },
  row: { gap: 8 },
  phoneButton: {
    height: 44,
    paddingInline: 18,
    borderRadius: 24,
    fontSize: "16px",
    fontWeight: 530,
  },
  phoneOK: { backgroundColor: t.accent, color: t.canvas, ":hover": { backgroundColor: t.accent } },
  phoneSheet: {
    paddingBottom: "max(22px,env(safe-area-inset-bottom))",
    paddingTop: 24,
    paddingInline: 21,
    gap: 19,
    width: "100%",
  },
  phoneField: {
    fontSize: "16px",
    height: 48,
    borderRadius: 14,
    paddingInline: 14,
    backgroundColor: t.hover,
    boxShadow: { default: "none", ":focus": "inset 0 0 0 1px var(--line)" },
  },
  phoneCheck: { height: 46, gap: 11, fontSize: d.ui },
  phoneName: { fontSize: "21px", fontWeight: 630 },
  mdName: { fontSize: "22px", fontWeight: 480, letterSpacing: "-.012em" },
  mdField: { backgroundColor: t.well, borderRadius: 15, height: 52 },
  mdButton: { height: 48, paddingInline: 22, fontSize: "15px" },
  checkbox: {
    boxShadow: t.miniShadow,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: t.edge,
    borderRadius: 4,
    width: 16,
    height: 16,
    flexShrink: 0,
  },
  tick: { color: t.canvas, backgroundColor: t.accent, borderColor: t.accent },
  notice: { color: t.danger, fontSize: d.small, overflowWrap: "anywhere" },
  group: { paddingBlock: 8, flexWrap: "wrap" },
  history: { width: "min(690px,calc(100vw - 28px))", height: "min(520px,80vh)" },
  version: {
    gap: 10,
    alignItems: "stretch",
    flexGrow: 1,
    minHeight: 0,
    "@media(max-width:600px)": { flexDirection: "column" },
  },
  revisions: {
    display: "flex",
    flexDirection: "column",
    overflowY: "auto",
    maxWidth: 165,
    minHeight: 0,
    "@media(max-width:600px)": { maxWidth: "100%", maxHeight: 90 },
  },
  preview: {
    backgroundColor: t.panel,
    borderRadius: d.m,
    padding: 14,
    margin: 0,
    overflow: "auto",
    fontFamily: d.mono,
    fontSize: d.small,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  issues: {
    overflowWrap: "anywhere",
    fontSize: d.small,
    display: "flex",
    gap: 9,
    flexDirection: "column",
    overflow: "auto",
    maxHeight: "46vh",
  },
});
type Props = { c: Controller; state: State; layer: Exclude<LayerType, { type: "image" }> };
type Action = Extract<LayerType, { type: "actions" }>;
function Menu({ c, menu }: { c: Controller; menu: Action }) {
  const mobile = c.w.state.mobile;
  const material = mobile && android;
  const { w } = c,
    entry = menu.id ? w.vault.entries.get(menu.id) : w.current;
  function item(
    key: string,
    Symbol: LucideIcon,
    label: string,
    run: () => void,
    active = false,
    shortcut?: string,
  ) {
    return (
      <button
        key={key}
        type="button"
        {...stylex.props(
          ui.listItem,
          s.item,
          mobile && s.phoneItem,
          material && s.materialItem,
          key === "note.trash" && ui.danger,
        )}
        onClick={() => {
          w.layer();
          run();
        }}
        role="menuitem"
      >
        {mobile ? (
          <span {...stylex.props(s.iconPhone, key === "note.trash" && ui.danger)}>
            <ActionIcon icon={Symbol} id={key} />
          </span>
        ) : (
          <Symbol size={15} {...stylex.props(key !== "note.trash" && s.menuIcon)} />
        )}
        <Label>{label}</Label>
        {active ? <Check size={mobile ? 20 : 14} /> : !mobile && <Keys chord={shortcut} />}
      </button>
    );
  }
  const command = (id: string) => {
    if (!c.available(id)) return null;
    const cmd = c.show(id, entry);
    // Only an open, editable target has a caret for the insertion.
    if (id === "note.attach" && (entry?.id !== w.active || w.state.settings.reading)) return null;
    if (cmd.needs && (!entry || (cmd.needs === "note" && entry.asset))) return null;
    const name =
      mobile && id === "editor.read"
        ? w.state.settings.reading
          ? "Edit note"
          : "Read only"
        : cmd.name;
    return item(id, cmd.icon, name, () => c.run(id, entry?.id), false, c.key(id));
  };
  const separator = (
    <div
      role="separator"
      {...stylex.props(ui.separator, mobile && s.sheetRule, material && s.mdRule)}
    />
  );
  const heading = stylex.props(s.heading, mobile && s.phoneHeading, ui.truncate);
  let children: ReactNode;
  switch (menu.kind) {
    case "vault":
      children = (
        <>
          {command("note.new")}
          {command("view.pins")}
          {!mobile && command("view.search")}
          {command("view.commands")}
          {w.state.sidebar.expanded.length > 0 && command("view.collapse")}
          {separator}
          {!w.state.transfer &&
            profiles().length > 1 &&
            profiles().map((p) =>
              item(
                p.id,
                SlidersHorizontal,
                p.name,
                () => {
                  if (w.profile.id !== p.id) void w.switch(p).catch(w.error);
                },
                w.profile.id === p.id,
              ),
            )}
          {item("new", Plus, "New vault", () => c.ask("vault"))}
          {command("vault.import")}
          {separator}
          {command("view.sync")}
          {command("view.settings")}
        </>
      );
      break;
    case "folder":
      children = (
        <>
          <div {...heading}>{menu.path}</div>
          {item("new", FilePlus2, "New note inside", () => c.ask("new", undefined, menu.path))}
          {item("import", FolderInput, "Add files here", () => c.choose(false, false, menu.path))}
          {item("folder", FolderPlus, "Import folder here", () => c.choose(true, false, menu.path))}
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
      role="menu"
      {...stylex.props(s.menu, mobile && s.compactMenu, material && s.materialMenu)}
      onKeyDown={(e) => {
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
      {mobile && (
        <div aria-hidden {...stylex.props(s.grabHit)} data-sheet-grab="">
          <div {...stylex.props(s.grab, material && s.grabMd)} />
        </div>
      )}
      {children}
    </div>
  );
}
function Prompt({ c, layer }: { c: Controller; layer: Extract<LayerType, { type: "prompt" }> }) {
  const input = useRef<HTMLInputElement>(null);
  const mobile = c.w.state.mobile,
    material = mobile && android;
  const button = [mobile && s.phoneButton, material && s.mdButton];
  const [failure, error] = useState(""),
    [submitting, pending] = useState(false),
    [links, update] = useState(!!c.w.vault.replica);
  const [title, action, placeholder] = {
    new: ["New note", "Create", "Folder / Note name"],
    rename: ["Rename or move", "Save", "Path in this vault"],
    vault: ["New vault", "Create", "Vault name"],
    label: ["Rename vault", "Save", "Vault name"],
  }[layer.kind];
  useLayoutEffect(() => {
    const field = input.current!,
      value = field.value;
    field.focus();
    const start = value.lastIndexOf("/") + 1;
    if (layer.kind === "rename")
      field.setSelectionRange(
        start,
        Math.max(start, value.lastIndexOf(".") > start ? value.lastIndexOf(".") : value.length),
      );
    else if (layer.kind === "label") field.select();
    else field.setSelectionRange(value.length, value.length);
  }, [layer]);
  return (
    <form
      {...stylex.props(s.sheet, mobile && s.phoneSheet)}
      onSubmit={(e) => {
        e.preventDefault();
        if (submitting) return;
        pending(true);
        error("");
        void c.submit(layer, input.current!.value, links).catch((e) => {
          error(e instanceof Error ? e.message : "Couldn’t save.");
          pending(false);
        });
      }}
    >
      <h2 {...stylex.props(s.title, mobile && s.phoneName, material && s.mdName)}>{title}</h2>
      <input
        ref={input}
        {...stylex.props(ui.field, s.input, mobile && s.phoneField, material && s.mdField)}
        defaultValue={layer.value}
        placeholder={placeholder}
        aria-label={title}
        onChange={() => {
          if (failure) error("");
        }}
        spellCheck={false}
        autoComplete="off"
      />
      {layer.kind === "rename" && c.w.vault.replica && (
        <button
          type="button"
          role="checkbox"
          aria-checked={links}
          {...stylex.props(ui.row, s.row, ui.tip, mobile && s.phoneCheck)}
          onClick={() => update(!links)}
        >
          <span {...stylex.props(s.checkbox, links && s.tick)}>{links && <Check size={14} />}</span>
          Update links to this file
        </button>
      )}
      {layer.kind === "vault" && (
        <p {...stylex.props(ui.tip)}>
          This vault starts on this device. You can import a folder or connect a hub from Settings.
        </p>
      )}
      {!!failure && (
        <p role="alert" {...stylex.props(s.notice)}>
          {failure}
        </p>
      )}
      <div {...stylex.props(ui.row, s.row)}>
        <span {...stylex.props(ui.fill)} />
        <Button xstyle={button} disabled={submitting} onClick={c.dismiss}>
          Cancel
        </Button>
        <Button
          type="submit"
          xstyle={[ui.primary, button, mobile && s.phoneOK]}
          disabled={submitting}
        >
          {action}
        </Button>
      </div>
    </form>
  );
}
function Versions({ c, id }: { c: Controller; id: string }) {
  const [entry] = useState(() => c.w.vault.entries.get(id));
  const [rows, set] = useState<{ at: number; text: string }[]>(),
    [i, select] = useState(0),
    [submitting, pending] = useState(false),
    [failure, error] = useState("");
  const changed = !entry || entry.deleted || entry.id !== id || c.w.vault.entries.get(id) !== entry;
  useEffect(() => {
    void c.w.vault.replica
      ?.history(id)
      .then((entries) => set(entries.reverse()))
      .catch(c.w.error);
  }, [c, id]);
  return (
    <div {...stylex.props(s.sheet, s.history, c.w.state.mobile && s.phoneSheet)}>
      <div {...stylex.props(ui.row, s.row)}>
        <h2 {...stylex.props(s.title)}>Restore a previous version</h2>
        <Label>{entry && displayName(entry.path)}</Label>
        <Icon label="Close" icon={X} onClick={c.dismiss} />
      </div>
      {rows && rows.length > 0 ? (
        <>
          <div {...stylex.props(ui.row, s.version)}>
            <div {...stylex.props(s.revisions)}>
              {rows.map((row, n) => (
                <button
                  key={row.at}
                  onClick={() => select(n)}
                  {...stylex.props(ui.listItem, i === n && ui.selected, ui.small)}
                >
                  {new Date(row.at).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </button>
              ))}
            </div>
            <pre {...stylex.props(s.preview, ui.fill)}>{rows[i].text}</pre>
          </div>
          <div {...stylex.props(ui.row)}>
            <span
              role={changed || failure ? "alert" : undefined}
              {...stylex.props(ui.tip, ui.fill)}
            >
              {changed
                ? "This note changed. Reopen this window to review it."
                : failure || "Saved on this device"}
            </span>
            <Button
              xstyle={ui.primary}
              disabled={changed || submitting}
              onClick={() => {
                if (changed || submitting) return;
                pending(true);
                error("");
                void c.restoreVersion(entry, rows[i].text).catch((e) => {
                  error(e instanceof Error ? e.message : "Couldn’t restore this version.");
                  pending(false);
                });
              }}
            >
              Restore version
            </Button>
          </div>
        </>
      ) : (
        <div {...stylex.props(ui.empty)}>{rows ? "No earlier versions on this device." : ""}</div>
      )}
    </div>
  );
}
// A settings page change replaces its content, never the dialog or navigation.
// Other invocations may carry fresh input, focus or submission state.
function identity(layer?: LayerType) {
  return layer?.type === "preferences" ? layer.type : layer;
}
// Dismissing changes app state immediately. Keep the visual surface alive
// until it reaches the bottom. Return keyboard focus before opening a new editor.
export function Layers({
  c,
  state,
  native,
  fallback,
}: {
  c: Controller;
  state: State;
  native?: ApplePalette;
  fallback: () => void;
}) {
  const layer = state.layer?.type === "image" ? undefined : state.layer;
  const sheet = state.mobile && !native && layer?.type !== "timeline";
  const [previous, retain] = useState(sheet ? layer : undefined);
  if (!sheet) {
    if (previous) retain(undefined);
  } else if (state.mobile && layer && layer !== previous) retain(layer);
  const current = layer ?? (state.mobile ? previous : undefined);
  const presentation = identity(current);
  const done = useCallback(
    () => retain((old) => (identity(old) === presentation ? undefined : old)),
    [presentation],
  );
  if (native && layer?.type === "palette") {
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
  }
  if (!current) return null;
  return (
    <Layer key={current.type} c={c} state={state} layer={current} exiting={!layer} done={done} />
  );
}
function Layer({ c, state, layer, exiting, done }: Props & { exiting: boolean; done: () => void }) {
  // Keep the outer surface for a smooth reversal. A new command needs
  // fresh input, focus and submission state even before the exit finishes.
  const presentation = identity(layer);
  const [invocation, renew] = useState({ presentation, generation: 0 });
  if (invocation.presentation !== presentation)
    renew({ presentation, generation: invocation.generation + 1 });
  const shade = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const menu = layer.type === "actions",
    palette = layer.type === "palette",
    mobile = state.mobile && layer.type !== "timeline";
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    if (exiting) return;
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    if (
      typeof presentation === "object" &&
      (presentation.type === "palette" || presentation.type === "prompt")
    ) {
      const input = dialog.querySelector<HTMLInputElement>("input:not([type=hidden])");
      if (input && document.activeElement !== input) input.focus({ preventScroll: true });
    } else if (state.mobile) dialog.focus({ preventScroll: true });
  }, [presentation, exiting, state.mobile]);
  useLayoutEffect(() => {
    const panel = ref.current!;
    if (!mobile) {
      panel.style.removeProperty("transform");
      return;
    }
    const surface = { panel, edge: "bottom" as const, shade: shade.current };
    if (exiting) {
      panel.close();
      slide(surface, false, done);
      return;
    }
    if (!panel.open) panel.showModal();
    slide(surface, true);
    return sheetDrag(surface, () => {
      if (identity(c.w.state.layer) === presentation) c.dismiss();
    });
  }, [mobile, exiting, c, done, presentation]);
  useLayoutEffect(() => {
    if (!menu || mobile) {
      ref.current?.style.removeProperty("top");
      ref.current?.style.removeProperty("left");
      return;
    }
    // Transform animations affect client rects. Clamp to the final layout
    // size so the last row stays reachable at both edges of the screen.
    const dialog = ref.current!;
    const position = () => {
      dialog.style.left =
        Math.max(8, Math.min(window.innerWidth - dialog.offsetWidth - 8, layer.at.x)) + "px";
      dialog.style.top =
        Math.max(8, Math.min(window.innerHeight - dialog.offsetHeight - 8, layer.at.y)) + "px";
    };
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [menu, mobile, layer, state.width]);
  const outside = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX < r.x || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      c.dismiss();
  };
  return (
    <>
      {mobile && <div aria-hidden {...stylex.props(s.shade)} ref={shade} />}
      <dialog
        inert={exiting}
        aria-hidden={exiting || undefined}
        data-sheet={mobile ? layer.type : undefined}
        key={layer.type}
        ref={ref}
        aria-label={
          menu
            ? "Actions"
            : palette
              ? "Quick actions"
              : layer.type === "timeline"
                ? "Version history"
                : layer.type === "preferences"
                  ? "Settings"
                  : "Damai"
        }
        {...stylex.props(
          s.dialog,
          layer.type === "timeline" && s.timeline,
          palette && !mobile && s.high,
          menu && !mobile && s.floating,
          mobile && s.mobile,
          mobile && s.handset,
          exiting && s.exiting,
          mobile && android && s.materialSheet,
          mobile && menu && s.actionSheet,
          mobile && (palette || layer.type === "preferences") && s.full,
          mobile && android && (palette || layer.type === "preferences") && s.screen,
        )}
        onMouseDown={outside}
        onCancel={(e) => {
          e.preventDefault();
          c.dismiss();
        }}
      >
        <Fragment key={invocation.generation}>
          {menu ? (
            <Menu c={c} menu={layer} />
          ) : palette ? (
            <Palette key={layer.mode} c={c} state={state} mode={layer.mode} initial={layer.query} />
          ) : layer.type === "prompt" ? (
            <Prompt c={c} layer={layer} />
          ) : layer.type === "preferences" ? (
            <Preferences c={c} state={state} page={layer.page} />
          ) : layer.type === "timeline" ? (
            <Timeline c={c} key={layer.id} id={layer.id} mobile={state.mobile} />
          ) : layer.type === "versions" ? (
            <Versions c={c} id={layer.id} />
          ) : (
            <div {...stylex.props(s.sheet, mobile && s.phoneSheet)}>
              <div {...stylex.props(ui.row)}>
                <h2 {...stylex.props(s.title, ui.fill)}>Import summary</h2>
                <Icon label="Close" icon={X} onClick={c.dismiss} />
              </div>
              <p>
                {layer.result.imported.toLocaleString()} added · {layer.result.same} unchanged ·{" "}
                {layer.result.conflicts} conflicts · {layer.result.skipped} skipped ·{" "}
                {layer.result.failed} failed
              </p>
              {layer.result.skipped > 0 && (
                <p {...stylex.props(ui.tip)}>
                  Hidden files, plugin settings and dependency folders stay outside your vault.
                </p>
              )}
              <div {...stylex.props(s.issues)}>
                {layer.result.issues.map((issue, index) => (
                  <div key={index}>
                    {issue.path}
                    <br />
                    <span {...stylex.props(ui.muted)}>{issue.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Fragment>
      </dialog>
    </>
  );
}
