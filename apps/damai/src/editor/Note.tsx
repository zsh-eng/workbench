import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { Search, ChevronDown, ChevronUp, X } from "lucide-react";
import { EditorView } from "@codemirror/view";
import { SearchQuery, openSearchPanel, closeSearchPanel, setSearchQuery } from "@codemirror/search";
import { Icon, ui } from "../design/ui";
import { composingKey } from "../design/platform";
import { d, t } from "../design/tokens.stylex";
import type { SettingsValue } from "../shell/workspace";
import type { Controller } from "../shell/controller";
import { writer } from "./editor";
import { bindPhoneWriting } from "./phone-writing";

const s = stylex.create({
  root: {
    position: "relative",
    overflow: "hidden",
    height: "100%",
    display: "flex",
    flexDirection: "column",
    containerType: "inline-size",
    isolation: "isolate",
    backgroundColor: t.canvas,
  },
  finding: { "--editor-top": "14px" },
  area: {
    minHeight: 0,
    width: "100%",
    minWidth: 0,
    flexGrow: 1,
    position: "relative",
    overflow: "hidden",
  },
  mode: {
    position: "absolute",
    insetInlineEnd: 15,
    bottom: 11,
    fontSize: d.micro,
    lineHeight: "16px",
    fontFamily: d.mono,
    color: t.muted,
    backgroundColor: t.panel,
    boxShadow: t.miniShadow,
    padding: "2px 6px",
    borderRadius: d.s,
    pointerEvents: "none",
    zIndex: 4,
  },
  find: {
    height: 40,
    flexShrink: 0,
    paddingInline: 14,
    backgroundColor: t.canvas,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: t.border,
    display: "grid",
    alignItems: "center",
    color: t.muted,
    columnGap: 4,
    gridTemplateColumns: "18px minmax(0,1fr) 79px repeat(3,27px)",
    "@media (pointer:coarse)": {
      height: 47,
      gridTemplateColumns: "18px minmax(0,1fr) 70px repeat(3,38px)",
      paddingInline: 9,
      columnGap: 2,
    },
  },
  input: {
    outlineStyle: "none",
    backgroundColor: "transparent",
    width: "100%",
    color: t.ink,
    height: "100%",
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
    borderBottomColor: { default: "transparent", ":focus": t.ring },
  },
  counter: {
    textAlign: "end",
    marginInlineEnd: 8,
    fontSize: d.small,
    lineHeight: "20px",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    color: t.faint,
  },
});
type Editor = ReturnType<typeof writer>;
type Props = { c: Controller; file: string; pane: string; tab: string; settings: SettingsValue };
export function Note({ c, file, pane, tab, settings }: Props) {
  const root = useRef<HTMLDivElement>(null),
    editor = useRef<Editor | null>(null);
  const [mode, showMode] = useState("");
  const [find, setFind] = useState<{ view: EditorView; start: string }>();
  useLayoutEffect(() => {
    const current = writer(root.current!, c, pane, file, tab, showMode);
    editor.current = current;
    const unbind = bindPhoneWriting(c, current.view);
    const reveal = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== pane) return;
      const { state } = current.view,
        { from, to } = state.selection.main;
      setFind({
        view: current.view,
        start: to - from > 0 && to - from < 180 ? state.sliceDoc(from, to) : "",
      });
    };
    window.addEventListener("damai:find", reveal);
    return () => {
      window.removeEventListener("damai:find", reveal);
      unbind?.();
      editor.current = null;
      current.destroy();
    };
  }, [c, file, pane, tab]);
  useLayoutEffect(() => editor.current?.configure(settings), [settings]);
  return (
    <div {...stylex.props(s.root)} data-note={file}>
      {find && (
        <Find
          view={find.view}
          initial={find}
          dismiss={() => {
            editor.current?.clearFind();
            setFind(undefined);
            find.view.focus();
          }}
        />
      )}
      <div ref={root} {...stylex.props(s.area, find && s.finding)} />
      {mode && (
        <span {...stylex.props(s.mode)} aria-label="Vim mode" data-mode={mode}>
          {mode}
        </span>
      )}
    </div>
  );
}
function Find({
  view,
  initial,
  dismiss,
}: {
  view: EditorView;
  initial: { start: string };
  dismiss: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const origin = useRef(view.state.selection.main.from);
  type Hit = { from: number; to: number };
  const current = useRef<
    { doc: EditorView["state"]["doc"]; value: string; rows: Hit[] } | undefined
  >(undefined);
  const [which, setWhich] = useState(0);
  const [count, setCount] = useState(0);
  function matches(value: string) {
    const { state } = view,
      cache = current.current;
    if (cache?.doc === state.doc && cache.value === value) return cache.rows;
    const rows: Hit[] = [];
    if (value) {
      const cursor = new SearchQuery({ search: value, literal: true }).getCursor(state);
      for (let hit = cursor.next(); !hit.done && rows.length < 10_000; hit = cursor.next())
        rows.push(hit.value);
    }
    current.current = { doc: state.doc, value, rows };
    setCount(rows.length);
    return rows;
  }
  function select(rows: Hit[], index: number) {
    if (!rows.length) {
      setWhich(0);
      return;
    }
    const i = (rows.length + index) % rows.length,
      hit = rows[i];
    setWhich(i + 1);
    view.dispatch({
      selection: { anchor: hit.from, head: hit.to },
      effects: EditorView.scrollIntoView(hit.from, { y: "center" }),
    });
  }
  function query(value: string) {
    view.dispatch({
      effects: setSearchQuery.of(new SearchQuery({ search: value, literal: true })),
    });
    const rows = matches(value);
    select(
      rows,
      Math.max(
        0,
        rows.findIndex((h) => h.from >= origin.current),
      ),
    );
  }
  function active(rows: Hit[]) {
    const { from, to } = view.state.selection.main;
    return rows.findIndex((h) => h.from === from && h.to === to);
  }
  function move(delta: 1 | -1) {
    const rows = matches(input.current!.value);
    const index = active(rows);
    if (index >= 0) return select(rows, index + delta);
    const after = rows.findIndex((h) => h.from >= view.state.selection.main.from);
    select(rows, (after < 0 ? rows.length : after) + (delta < 0 ? -1 : 0));
  }
  const refresh = useEffectEvent(() => {
    if (input.current) setWhich(active(matches(input.current.value)) + 1);
  });
  const init = useEffectEvent(query);
  useLayoutEffect(() => {
    openSearchPanel(view);
    const field = input.current!;
    if (initial.start) field.value = initial.start;
    field.focus();
    field.select();
    init(field.value);
    // Other splits and sync can edit this note too. Recount off the input
    // path, without moving the selection or stealing focus. Navigation
    // always checks the document identity itself, including before a recount.
    let timer: number | undefined;
    const edited = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => refresh(), 65);
    };
    view.dom.addEventListener("damai:find-change", edited);
    return () => {
      clearTimeout(timer);
      view.dom.removeEventListener("damai:find-change", edited);
      if (view.dom.isConnected) closeSearchPanel(view);
    };
  }, [view, initial]);
  return (
    <div {...stylex.props(s.find)} role="search">
      <Search size={15} aria-hidden />
      <input
        {...stylex.props(s.input)}
        placeholder="Find in note"
        aria-label="Find in note"
        ref={input}
        spellCheck={false}
        onInput={(e) => query(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (composingKey(e.nativeEvent)) return;
          if (e.key === "Escape") {
            e.preventDefault();
            dismiss();
          } else if (e.key === "Enter") {
            e.preventDefault();
            move(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span {...stylex.props(s.counter, ui.truncate)} aria-live="polite">
        {!which && count
          ? count === 1
            ? "1 match"
            : (count === 10000 ? "10k+" : count) + " matches"
          : which + " / " + (count === 10000 ? "10k+" : count)}
      </span>
      <Icon label="Previous result" icon={ChevronUp} onClick={() => move(-1)} disabled={!count} />
      <Icon label="Next result" icon={ChevronDown} onClick={() => move(1)} disabled={!count} />
      <Icon label="Close find" icon={X} onClick={dismiss} />
    </div>
  );
}
