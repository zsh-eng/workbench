import { useLayoutEffect, useState, useRef, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CodeXml,
  Ellipsis,
  FileSearch,
  Folder,
  Info,
  Paperclip,
  SquarePen,
  type LucideIcon,
} from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { android, appleNavigation, type PhoneChrome } from "../design/platform";
import { Material, type MaterialName } from "../design/Material";
import { displayName } from "../vault/records";
import { PhoneDestinations } from "../journal/Nav";
import { ui } from "../design/ui";
import type { Controller } from "./controller";
import { NewTitle, RenameTitle } from "./Naming";
import { anchor } from "./Panes";
import { paneActions } from "./commands";
import type { State } from "./workspace";

const s = stylex.create({
  overlay: {
    position: "absolute",
    insetInline: 0,
    top: "env(safe-area-inset-top)",
    bottom: 0,
    pointerEvents: "none",
    zIndex: 6,
    color: t.ink,
    marginInlineStart: "env(safe-area-inset-left)",
    marginInlineEnd: "env(safe-area-inset-right)",
  },
  veil: {
    position: "absolute",
    insetInline: 0,
    top: 0,
    height: "calc(var(--chrome-top) + 12px)",
    backgroundImage:
      "linear-gradient(to bottom, var(--canvas), color-mix(in srgb,var(--canvas) 97%, transparent) 45%,color-mix(in srgb,var(--canvas) 80%, transparent) 61%,transparent)",
  },
  footVeil: {
    top: "auto",
    bottom: 0,
    // The controls stop above the home indicator. Their fade must continue
    // to the viewport edge or text reappears underneath the opaque stop.
    height: "calc(var(--chrome-bottom) + env(safe-area-inset-bottom) + 22px)",
    backgroundImage:
      "linear-gradient(to top, var(--canvas) env(safe-area-inset-bottom), color-mix(in srgb,var(--canvas) 90%, transparent) calc(env(safe-area-inset-bottom) + var(--chrome-bottom) * .3 + 5px), transparent)",
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingInline: 16,
    position: "absolute",
    insetInline: 0,
  },
  above: {
    top: 0,
    height: "var(--chrome-top)",
    "@media(max-width:365px)": { paddingInline: 10, gap: 5 },
  },
  leading: { display: "flex", width: 96, flexShrink: 0 },
  titleDim: { opacity: 0, pointerEvents: "none" },
  title: {
    transitionProperty: "opacity",
    transitionDuration: "115ms",
    transitionTimingFunction: d.ease,
    "@media(max-width:365px)": { fontSize: "15px" },
  },
  singleGroup: { justifyContent: "center" },
  joined: { display: "flex", alignItems: "center", gap: 4, pointerEvents: "auto" },
  below: {
    "@media(max-width:365px)": { paddingInline: 7, gap: 4 },
    bottom: "env(safe-area-inset-bottom)",
    height: "var(--chrome-bottom)",
    justifyContent: "space-between",
  },
  // Web fallback for Safari. The native iOS app draws these with UIKit.
  glass: {
    display: "inline-flex",
    alignItems: "center",
    borderRadius: 99,
    flexShrink: 0,
    pointerEvents: "auto",
    backgroundColor: "color-mix(in srgb,var(--canvas) 68%,transparent)",
    backdropFilter: "saturate(165%) blur(18px)",
    WebkitBackdropFilter: "saturate(165%) blur(18px)",
    boxShadow:
      "inset 0 0 0 .65px color-mix(in srgb,var(--ink) 11%,transparent), inset 0 1.5px 0 rgba(255,255,255,.36), 0 3px 17px rgba(19,18,30,.082), 0 1px 4px rgba(19,18,32,.025)",
    "@media(prefers-reduced-transparency:reduce)": {
      backgroundColor: t.canvas,
      backdropFilter: "none",
      WebkitBackdropFilter: "none",
    },
  },
  pair: { paddingInline: 4 },
  key: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    pointerEvents: "auto",
    width: 44,
    height: 44,
    backgroundColor: "transparent",
    color: t.ink,
    borderRadius: 100,
    fontWeight: 530,
    fontSize: "14px",
    flexShrink: 0,
    transitionProperty: "background-color",
    transitionDuration: "100ms",
    transitionTimingFunction: d.ease,
    ":active": { backgroundColor: t.chosen, "--phone-press": ".94" },
  },
  // Scale the ink only. A held or releasing button keeps its whole target.
  glyph: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    transform: "scale(var(--phone-press, 1))",
    pointerEvents: "none",
    transitionProperty: "transform",
    transitionDuration: "100ms",
    transitionTimingFunction: d.ease,
  },
  accent: { backgroundColor: t.accent, color: t.canvas, ":active": { backgroundColor: t.accent } },
  name: {
    display: "block",
    fontSize: "16px",
    fontWeight: 610,
    letterSpacing: "-.025em",
    textAlign: "center",
    lineHeight: 1.25,
    pointerEvents: "auto",
    borderRadius: d.s,
    paddingBlock: 8,
  },
  topMaterial: {
    paddingInlineStart: 4,
    paddingInlineEnd: 4,
    gap: 0,
    backgroundColor: t.canvas,
    transitionProperty: "background-color",
    transitionDuration: d.enter,
  },
  solid: { backgroundColor: t.well },
  nameMaterial: {
    fontSize: "20px",
    lineHeight: "26px",
    fontWeight: 470,
    marginInlineStart: 10,
    marginInlineEnd: 5,
    letterSpacing: "-.01em",
    textAlign: "start",
  },
  md: { width: 48, height: 48 },
  disabled: { opacity: 0.32, cursor: "default" },
  dock: { justifyContent: "center", gap: 12, paddingBottom: 12, paddingInline: 10 },
  tabsCompact: { display: "inline-flex", "@media(max-width:367px)": { display: "none" } },
  bar: {
    "@media(max-width:367px)": { gap: 0, paddingInline: 4 },
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: 64,
    borderRadius: 40,
    gap: 4,
    paddingInline: 8,
    backgroundColor: t.well,
    color: t.ink,
    boxShadow: t.shadow,
    pointerEvents: "auto",
  },
  fab: {
    width: 56,
    height: 56,
    borderRadius: 17,
    backgroundColor: t.accentSoft,
    color: "#003732",
    boxShadow: t.shadow,
    ":active": { "--phone-press": ".95", backgroundColor: t.chosen },
  },
  fabDark: { color: "#aaefe0" },
  done: { backgroundColor: t.accent, color: t.canvas, ":active": { backgroundColor: t.accent } },
});

type Props = {
  nativeSheet: boolean;
  nativeSidebar: boolean;
  c: Controller;
  state: State;
  keyboard: boolean;
  dark: boolean;
};
type Action = [string, string, LucideIcon, MaterialName];
const files: Action = ["view.sidebar", "Show files", Folder, "menu"];
const info: Action = ["view.inspector", "Note details", Info, "info"];
const more: Action = ["view.more", "Pane actions", Ellipsis, "more_vert"];
const create: Action = ["note.new", "New note", SquarePen, "add"];
const back: Action = ["history.back", "Back", ChevronLeft, "arrow_back"];
const forward: Action = ["history.forward", "Forward", ChevronRight, "arrow_forward"];
const attach: Action = ["note.attach", "Add attachment", Paperclip, "attach_file"];
const find: Action = ["editor.find", "Find in note", FileSearch, "find_in_page"];
const source: Action = ["editor.live", "Toggle Markdown source", CodeXml, "code"];
const tabs: Action = ["view.tabs", "Open tabs", SquarePen, "tabs"];
const done: Action = ["done", "Finish editing", Check, "check"];

function PhoneKey({
  action,
  disabled,
  onPress,
  xstyle,
  children,
}: {
  action: Action;
  disabled?: boolean;
  onPress: (id: string, button: HTMLElement) => void;
  xstyle?: stylex.StyleXStyles;
  children?: ReactNode;
}) {
  const [id, label, Symbol, glyph] = action;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      {...stylex.props(s.key, android && s.md, xstyle, disabled && s.disabled)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => onPress(id, e.currentTarget)}
    >
      <span aria-hidden {...stylex.props(s.glyph)}>
        {android ? (
          <Material name={glyph} />
        ) : id === "view.tabs" ? (
          <svg
            width={23}
            height={23}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden
          >
            <rect x={8} y={3} width={13} height={13} rx={3} />
            <path
              d="M15.8 18.6a3 3 0 0 1-3 2.4h-7a3 3 0 0 1-3-3v-7a3 3 0 0 1 2.5-3"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <Symbol
            size={id === "view.more" ? 25 : 22}
            strokeWidth={id === "view.more" ? 3 : 2.05}
            aria-hidden
          />
        )}
      </span>
      {children}
    </button>
  );
}

// Keep the layer outside the scroller. Crossing the first heading changes
// the compact title once, not on each scroll frame or editor transaction.
export function Phone({ c, state, keyboard, dark, nativeSheet, nativeSidebar }: Props) {
  const { mobile, drawer, layer, zen, journal } = state;
  const current = c.w.current;
  const [raised, setRaised] = useState(false);
  const [editing, setEditing] = useState(false);
  const [finding, setFinding] = useState(false);
  const [bridge, connect] = useState(appleNavigation);
  const swipe = useRef<number | null>(null);
  const file = current?.id;
  useLayoutEffect(() => {
    if (!mobile) return;
    const update = (event?: Event) => {
      const el = event?.target;
      if (el instanceof Element && !(el.matches(".cm-scroller") && el.closest("[data-focused]")))
        return;
      const scroll = c.view?.scrollDOM.scrollTop ?? 0;
      setRaised(scroll > 45);
    };
    let frame = 0;
    const readFocus = () => {
      setEditing(
        !!document.activeElement?.matches(
          journal
            ? '[data-journal] :is(textarea,input,[contenteditable="true"])'
            : '[data-focused] .cm-content[contenteditable="true"]',
        ),
      );
      setFinding(!!document.querySelector("[data-focused] [role=search]"));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(readFocus);
    };
    update();
    readFocus();
    document.addEventListener("scroll", update, true);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", update, true);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
    };
  }, [mobile, file, c, state.layout.focused, journal]);

  const rename =
    state.naming?.kind === "rename" && state.naming.pane === state.layout.focused
      ? state.naming
      : undefined;
  const visible = journal
    ? mobile && !state.journalOverlay && !keyboard
    : mobile &&
      (!layer || nativeSheet || layer.type === "actions") &&
      (state.naming?.kind !== "move" || state.naming.pane !== state.layout.focused) &&
      (!drawer || (nativeSidebar && drawer === "left")) &&
      !zen &&
      !finding;
  const name = current ? displayName(current.path) : c.w.profile.name;
  const hasHeading =
    current?.kind === "note" &&
    (state.settings.live || state.settings.reading) &&
    /^#\s/.test(current.text);
  const title = !raised && hasHeading ? "" : name;
  const hasBack =
    !!c.w.pane.back.length ||
    c.w.provisional.has(c.w.active) ||
    c.mobileSearch?.file === c.w.active;
  const hasForward = !!c.w.pane.forward.length;
  const pinned = !!file && state.sidebar.pins.includes(file);
  const reading = state.settings.reading;
  const kind = current?.kind;
  // The native header can display a title but has no editable title field.
  const newTitle = !journal && current && c.w.hasNewTitle(current.id);
  const inline = !!rename || !!newTitle;
  useLayoutEffect(() => {
    if (!bridge) return;
    const value: PhoneChrome = {
      visible: visible && !inline,
      journal: !!journal,
      title,
      dark,
      back: hasBack,
      forward: hasForward,
      file: file ?? "",
      actions: paneActions(kind, reading, pinned),
      editing,
      keyboard,
    };
    let disposed = false;
    void bridge.postMessage(value).then(
      (ok) => {
        if (!disposed && !ok) connect(undefined);
      },
      () => {
        if (!disposed) connect(undefined);
      },
    );
    return () => {
      disposed = true;
    };
  }, [
    bridge,
    inline,
    visible,
    journal,
    title,
    dark,
    hasBack,
    hasForward,
    editing,
    keyboard,
    file,
    kind,
    reading,
    pinned,
  ]);

  if (!mobile || zen || (!journal && finding) || (bridge && !visible)) return null;
  if (journal) {
    if (bridge || !visible) return null;
    return (
      <div {...stylex.props(s.overlay)}>
        <nav
          aria-label="Mobile navigation"
          {...stylex.props(s.row, s.below, android && s.dock, s.singleGroup)}
        >
          <div {...stylex.props(android ? s.joined : s.glass)}>
            <PhoneDestinations c={c} journal />
          </div>
        </nav>
      </div>
    );
  }
  const writing = editing && current?.kind === "note" && !state.settings.reading;
  const act = (id: string, button?: HTMLElement) => {
    if (id === "view.more" && button)
      return c.w.layer({ type: "actions", kind: "more", id: current?.id, at: anchor(button) });
    if (id === "done") {
      c.view?.contentDOM.blur();
      return;
    }
    c.run(id);
  };
  const key = (action: Action, xstyle?: stylex.StyleXStyles, label?: string) => (
    <PhoneKey
      action={action}
      disabled={action === forward ? !hasForward : action === back ? !hasBack : undefined}
      key={action[0]}
      xstyle={xstyle}
      onPress={act}
    >
      {label}
    </PhoneKey>
  );
  const single = (action: Action, xstyle?: stylex.StyleXStyles) => (
    <div {...stylex.props(s.glass)}>{key(action, xstyle)}</div>
  );
  const currentTitle = title || (android ? c.w.profile.name : "");
  return (
    <div
      {...stylex.props(s.overlay)}
      inert={!visible}
      aria-hidden={!visible}
      data-navigation={bridge && !inline ? "native" : android ? "material" : "web"}
    >
      {!android && <div {...stylex.props(s.veil)} />}
      <div aria-hidden="true" data-bottom-fade="" {...stylex.props(s.veil, s.footVeil)} />
      {(!bridge || inline) && (
        <>
          <div
            {...stylex.props(
              s.row,
              s.above,
              android && s.topMaterial,
              android && raised && s.solid,
            )}
          >
            {!rename &&
              (android ? key(files) : <div {...stylex.props(s.leading)}>{single(files)}</div>)}
            {rename ? (
              <RenameTitle key={rename.entry.id} c={c} naming={rename} />
            ) : newTitle ? (
              <NewTitle key={current.id} c={c} entry={current} />
            ) : currentTitle || !android ? (
              <button
                {...stylex.props(
                  ui.fill,
                  ui.truncate,
                  s.name,
                  android ? s.nameMaterial : s.title,
                  !currentTitle && s.titleDim,
                )}
                tabIndex={currentTitle ? 0 : -1}
                aria-hidden={!currentTitle}
                onClick={() => (title && current ? c.ask("rename", current) : act("view.sidebar"))}
              >
                {currentTitle || name}
              </button>
            ) : (
              <div {...stylex.props(ui.fill)} />
            )}
            {rename ? null : android ? (
              <>
                {key(info)}
                {key(more)}
              </>
            ) : (
              <div {...stylex.props(s.glass, s.pair)}>
                {key(info)}
                {key(more)}
              </div>
            )}
          </div>
          <nav
            aria-label={writing ? "Editing" : "Mobile navigation"}
            {...stylex.props(s.row, s.below, android && s.dock)}
            onTouchStart={(e) => {
              swipe.current = e.touches.length === 1 ? e.touches[0].clientX : null;
            }}
            onTouchEnd={(e) => {
              if (swipe.current === null) return;
              const dx = e.changedTouches[0].clientX - swipe.current;
              if (Math.abs(dx) > 55) c.nextTab(dx < 0 ? 1 : -1);
              swipe.current = null;
            }}
          >
            {!writing && !android && (
              <div {...stylex.props(s.glass, s.pair)}>
                {key(back)}
                {key(forward)}
              </div>
            )}
            <div {...stylex.props(android ? s.bar : [s.glass, s.pair])}>
              {writing ? (
                <>
                  {key(attach)}
                  {key(find)}
                  {key(source)}
                </>
              ) : (
                <>
                  {android && (
                    <>
                      {key(back)}
                      {key(forward)}
                    </>
                  )}
                  <PhoneDestinations c={c} />
                  {android && key(tabs, s.tabsCompact)}
                </>
              )}
            </div>
            {android ? (
              key(writing ? done : create, [s.fab, dark && s.fabDark, writing && s.done])
            ) : writing ? (
              single(done, s.accent)
            ) : (
              <div {...stylex.props(s.glass, s.pair)}>
                {key(tabs)}
                {key(create)}
              </div>
            )}
          </nav>
        </>
      )}
    </div>
  );
}
