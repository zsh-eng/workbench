import {
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from "@codemirror/state";
import {
  history,
  historyKeymap,
  defaultKeymap,
  indentLess,
  indentMore,
} from "@codemirror/commands";
import { foldGutter, foldKeymap, indentUnit, bracketMatching } from "@codemirror/language";
import { search, SearchQuery, setSearchQuery } from "@codemirror/search";
import { completionStatus, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  Decoration,
  EditorView,
  keymap,
  lineNumbers,
  placeholder,
  type DecorationSet,
  type KeyBinding,
} from "@codemirror/view";
import { Vim, editorSelection, watchVim, vimEditing } from "@workbench/markdown-editor";
import { safeSelection } from "@workbench/markdown-editor/selection";
import type { SettingsValue } from "../shell/workspace";
import type { Controller } from "../shell/controller";
import { pulse } from "../shell/navigation";
import { appleWriteAtPoint } from "../design/platform";
import { agentLayers } from "./agent-layer";
import { mirrored } from "./documents";
import { livePreview } from "./live";
import { markdownInput, markdownSupport } from "./markdown";

const theme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--canvas)",
    color: "var(--ink)",
    fontSize: "var(--font-size)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    backgroundColor: "var(--canvas)",
    isolation: "isolate",
    position: "relative",
    fontFamily: "var(--body)",
    lineHeight: "var(--leading)",
    alignItems: "stretch",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
    paddingInline: "var(--gutter, clamp(24px,6cqi,74px))",
    scrollPaddingBlock: "10vh",
    overflowAnchor: "none",
  },
  ".cm-content": {
    width: "100%",
    minWidth: "0",
    maxWidth: "var(--measure)",
    marginInline: "auto",
    padding: "var(--editor-top,32px) 0 max(var(--editor-end,140px),30dvh)",
    fontFamily: "var(--body)",
    color: "var(--prose)",
    fontWeight: 400,
    letterSpacing: "var(--tracking,-.012em)",
    fontSize: "var(--font-size)",
    lineHeight: "var(--leading)",
    flex: "1 0 auto",
    caretColor: "var(--editor-caret, var(--accent))",
    overflowWrap: "anywhere",
    outline: "none",
  },
  // Touch typing and reading mode use native selection. Desktop drawing
  // hides that layer via CodeMirror's own higher-priority theme.
  ".cm-line::selection, .cm-line ::selection": {
    backgroundColor: "var(--editor-selection)",
  },
  ".cm-line": { padding: "0" },
  ".cm-lineNumbers .cm-gutterElement": {
    fontFamily: "var(--mono)",
    fontSize: "var(--font-size)",
    color: "var(--faint)",
    paddingRight: "10px",
    opacity: ".7",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-gutters": {
    border: "none",
    background: "var(--canvas)",
    marginRight: "16px",
  },
  // The sticky gutter needs its own space, including in narrow source
  // panes. Shrink wrapped content to fit beside it without covering column 0.
  ".cm-gutters ~ .cm-content.cm-lineWrapping": { flexShrink: "1" },
  ".cm-foldGutter": { color: "var(--faint)" },
  ".cm-placeholder": { color: "var(--faint)" },
  ".cm-searchMatch": { background: "var(--hit)", borderRadius: "2px" },
  ".cm-searchMatch.cm-searchMatch-selected": { boxShadow: "inset 0 0 0 1px var(--ring)" },
  ".cm-panels": {
    fontFamily: "var(--mono)",
    border: "none",
    background: "var(--panel)",
    fontSize: "13px",
    color: "var(--ink)",
  },
  ".cm-panels-bottom": { borderTop: "1px solid var(--border)", padding: "4px 9px" },
  ".cm-vim-panel input": { color: "var(--ink)", fontFamily: "var(--mono)", outline: "none" },
  ".cm-vim-panel": { fontFamily: "var(--mono)", color: "var(--ink)", padding: "0 6px" },
  ".cm-tooltip": {
    fontFamily: "var(--sans)",
    fontSize: "13px",
    background: "var(--pop)",
    color: "var(--ink)",
    border: "none",
    borderRadius: "9px",
    boxShadow: "var(--shadow)",
    overflow: "hidden",
  },
  ".dm-pulse": { animation: "dm-hit 1100ms var(--ease) both", borderRadius: "3px" },
  ".cm-matchingBracket": { backgroundColor: "var(--accent-soft)", color: "var(--accent)" },
});
const clearPulse = StateEffect.define<null>();
const currentFlash = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const effect of tr.effects) {
      if (effect.is(clearPulse)) return Decoration.none;
      if (effect.is(pulse)) {
        const { from, to } = effect.value;
        if (to && to > from)
          return Decoration.set([Decoration.mark({ class: "dm-pulse" }).range(from, to)]);
      }
    }
    return tr.docChanged || tr.selection ? Decoration.none : set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

type JournalCommand = "write" | "quit" | "wq";
const journalCommands = new WeakMap<EditorView, (action: JournalCommand) => void>();
const running = new WeakMap<EditorView, { c: Controller; pane: string; tab: string }>();
for (const [name, short, id] of [
  ["write", "w", "editor.save"],
  ["quit", "q", "pane.close"],
  ["split", "sp", "pane.down"],
  ["vsplit", "vs", "pane.right"],
  ["only", "on", "pane.zoom"],
  ["files", undefined, "view.quickOpen"],
  ["bnext", "bn", "tab.next"],
  ["bprevious", "bp", "tab.prev"],
] as const) {
  Vim.defineEx(name, short, (cm) => {
    const action = journalCommands.get(cm.cm6);
    if (action) {
      if (name === "write" || name === "quit") queueMicrotask(() => action(name));
      return;
    }
    queueMicrotask(() => running.get(cm.cm6)?.c.run(id));
  });
}
Vim.defineEx("wq", undefined, (cm) => {
  const action = journalCommands.get(cm.cm6);
  if (action) {
    queueMicrotask(() => action("wq"));
    return;
  }
  const source = running.get(cm.cm6);
  if (!source) return;
  const { c, tab, pane } = source;
  void c.w.documents
    .flush()
    .then(() => c.closeTab(tab, pane))
    .catch(c.w.error);
});
function surround(view: EditorView, prefix: string, suffix = prefix) {
  if (view.state.readOnly) return false;
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const { from, to } = range;
      if (
        from >= prefix.length &&
        state.sliceDoc(from - prefix.length, from) === prefix &&
        state.sliceDoc(to, to + suffix.length) === suffix
      )
        return {
          changes: [
            { from: from - prefix.length, to: from },
            { from: to, to: to + suffix.length },
          ],
          range: EditorSelection.range(from - prefix.length, to - prefix.length),
        };
      return {
        changes: [
          { from, insert: prefix },
          { from: to, insert: suffix },
        ],
        range: EditorSelection.range(from + prefix.length, to + prefix.length),
      };
    }),
    { scrollIntoView: true, userEvent: "input.format" },
  );
  return true;
}
const markdownKeys: KeyBinding[] = [
  { key: "Mod-i", run: (view) => surround(view, "*") },
  { key: "Mod-Shift-b", run: (view) => surround(view, "**") },
  { key: "Mod-Shift-k", run: (view) => surround(view, "[[", "]]") },
  { key: "Mod-Shift-x", run: (view) => surround(view, "~~") },
  {
    key: "Tab",
    run: (v) => {
      // A pending wiki lookup also fires for plain typing. Only a visible
      // completion menu should take Tab away from a list.
      if (completionStatus(v.state) === "active") return false;
      const { selection, doc } = v.state;
      return (
        (!selection.main.empty ||
          /^\s*(?:[-+*]|\d+[.)])\s/.test(doc.lineAt(selection.main.from).text)) &&
        indentMore(v)
      );
    },
  },
  { key: "Shift-Tab", run: (v) => indentLess(v) },
];
const writing = () => [
  markdownInput,
  closeBrackets(),
  keymap.of([
    ...markdownKeys,
    ...closeBracketsKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...defaultKeymap,
  ]),
];

function options(settings: SettingsValue, label = "Note", native = false): Extension {
  return [
    EditorView.contentAttributes.of({
      "aria-label": label,
      "aria-multiline": "true",
      "aria-readonly": String(settings.reading || native),
      ...(native && !settings.reading
        ? { "aria-description": "Double-tap or press Return to edit this note." }
        : {}),
      tabindex: "0",
      spellcheck: String(settings.spellcheck),
      autocapitalize: "sentences",
      "data-gramm": "false",
    }),
    EditorState.readOnly.of(settings.reading),
    EditorView.editable.of(!settings.reading && !native),
    settings.lineNumbers ? [lineNumbers(), foldGutter()] : [],
    settings.wrap ? EditorView.lineWrapping : [],
  ];
}
export function writer(
  parent: HTMLElement,
  c: Controller,
  pane: string,
  file: string,
  tab: string,
  onMode: (mode: string) => void,
) {
  const entry = c.w.vault.entries.get(file)!;
  const buffer = c.w.documents.get(entry);
  const initial = c.initial(pane, file, tab);
  const opts = new Compartment(),
    mode = new Compartment(),
    rich = new Compartment();
  const local = livePreview(c.live(entry));
  const native = !!appleWriteAtPoint();
  const touch = matchMedia("(pointer:coarse)").matches;
  // readOnly prevents browser input but individual commands and extensions
  // can still dispatch transactions. Keep incoming vault edits in sync.
  const reading = [
    EditorState.changeFilter.of((tr) => !tr.docChanged || !!tr.annotation(mirrored)),
    // WebKit treats Backspace in non-editable content as browser history.
    keymap.of([...foldKeymap, { key: "Backspace", run: () => true, shift: () => true }]),
  ];
  const input = (s: SettingsValue) =>
    s.reading
      ? reading
      : native
        ? [keymap.of([...historyKeymap, ...foldKeymap])]
        : [
            s.vim ? Prec.highest(vimEditing()) : [],
            touch && !s.vim ? [] : editorSelection,
            writing(),
          ];
  const formatted = (s: SettingsValue) => (s.live || s.reading ? local : []);
  let current = c.settings;
  let timer: number | undefined;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: buffer.doc,
      selection: initial && safeSelection(buffer.doc, initial.anchor, initial.head),
      extensions: [
        theme,
        EditorView.scrollMargins.of(() =>
          c.w.state.mobile && !c.w.state.zen ? { top: 68, bottom: 90 } : {},
        ),
        opts.of(options(current, "Note", native)),
        placeholder("Start writing…"),
        mode.of(input(current)),
        rich.of(formatted(current)),
        markdownSupport,
        history(),
        c.undoMemory.resume(pane, tab, buffer.doc),
        bracketMatching(),
        indentUnit.of("  "),
        EditorState.tabSize.of(2),
        search({
          top: true,
          createPanel: () => {
            const dom = document.createElement("div");
            dom.hidden = true;
            return {
              dom,
              top: true,
              update(change) {
                if (change.docChanged)
                  change.view.dom.dispatchEvent(new Event("damai:find-change"));
              },
            };
          },
        }),
        currentFlash,
        agentLayers,
        EditorView.domEventHandlers({
          paste(event, v) {
            if (v.state.readOnly || !event.clipboardData?.files.length) return false;
            void c
              .attach(pane, file, [...event.clipboardData.files], v.state.selection.main.head)
              .catch(c.w.error);
            return true;
          },
          drop(event, v) {
            const files = event.dataTransfer?.files;
            if (v.state.readOnly || !files?.length) return false;
            event.preventDefault();
            event.stopPropagation();
            void c
              .attach(
                pane,
                file,
                [...files],
                v.posAtCoords({ x: event.clientX, y: event.clientY }) ??
                  v.state.selection.main.head,
              )
              .catch(c.w.error);
            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((tr) => tr.annotation(mirrored)))
            buffer.edit(update.view, update.changes, update.state.doc);
          if (update.transactions.some((tr) => tr.effects.some((e) => e.is(pulse)))) {
            clearTimeout(timer);
            timer = window.setTimeout(
              () => update.view.dispatch({ effects: clearPulse.of(null) }),
              1180,
            );
          }
        }),
      ],
    }),
  });
  if (initial?.snapshot && initial.size === buffer.doc.length)
    view.dispatch({ effects: initial.snapshot });
  else if (initial) {
    const { line, offset } = initial;
    if (line !== undefined && offset !== undefined && initial.size === buffer.doc.length) {
      // Before the first measure, cached line heights are estimates. A
      // 1px error per line is a completely different page in a long note.
      const state = view.state;
      view.requestMeasure({
        read: (v) =>
          v.state.doc === state.doc && v.state.selection.eq(state.selection)
            ? v.lineBlockAt(line).top - offset
            : undefined,
        write: (top, v) => {
          if (top !== undefined) v.scrollDOM.scrollTop = top;
        },
      });
    } else view.scrollDOM.scrollTop = initial.scroll;
    view.scrollDOM.scrollLeft = initial.left;
  }
  const { detach, rebind } = buffer.attach(view),
    unregister = c.register(pane, file, tab, view);
  const detachAgents = c.w.agents.attach(buffer, view);
  running.set(view, { c, pane, tab });
  let stop = watchVim(view, onMode);
  return {
    view,
    configure(next: SettingsValue) {
      if (current === next) return;
      const effects: StateEffect<unknown>[] = [];
      if (
        next.lineNumbers !== current.lineNumbers ||
        next.spellcheck !== current.spellcheck ||
        next.reading !== current.reading ||
        next.wrap !== current.wrap
      )
        effects.push(opts.reconfigure(options(next, "Note", native)));
      const changeMode = next.vim !== current.vim || next.reading !== current.reading;
      if (changeMode) {
        stop?.();
        effects.push(mode.reconfigure(input(next)));
      }
      if (next.live !== current.live || next.reading !== current.reading) {
        // Reset both delayed and in-flight completions before removing
        // their state field. Closing the menu alone leaves queries running.
        if (completionStatus(view.state))
          view.dispatch({
            selection: view.state.selection,
            annotations: Transaction.addToHistory.of(false),
          });
        effects.push(rich.reconfigure(formatted(next)));
      }
      current = next;
      if (effects.length) {
        view.dispatch({ effects });
        rebind();
      }
      if (changeMode) stop = watchVim(view, onMode);
      view.requestMeasure();
    },
    clearFind() {
      view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "" })) });
    },
    destroy() {
      clearTimeout(timer);
      c.parkUndo(pane, tab, view, file);
      detachAgents();
      unregister();
      stop?.();
      detach();
      running.delete(view);
      view.destroy();
    },
  };
}

export { theme as editorTheme };

// Journal Markdown shares note editing and presentation. It is deliberately
// detached from vault links, agent presence, wiki completion and vault undo.
export function journalWriter(
  parent: HTMLElement,
  settings: SettingsValue,
  mobile: boolean,
  text: string,
  changed: () => void,
  readOnly = false,
  command?: (action: JournalCommand) => void,
) {
  const vim = !mobile && !readOnly && settings.vim;
  const opts = { ...settings, reading: readOnly, wrap: true, lineNumbers: false };
  const rich = livePreview(
    { embed: async () => undefined, search: async () => [], follow: () => {} },
    true,
  );
  const journal = new EditorView({
    parent,
    doc: text,
    extensions: [
      theme,
      options(opts, "Document body"),
      placeholder("Start writing…"),
      readOnly
        ? [EditorState.changeFilter.of((tr) => !tr.docChanged)]
        : [
            vim ? Prec.highest(vimEditing()) : [],
            mobile ? [] : editorSelection,
            writing(),
            EditorView.updateListener.of((u) => {
              if (u.docChanged) changed();
            }),
          ],
      settings.live || readOnly ? rich : [],
      markdownSupport,
      history(),
      bracketMatching(),
      indentUnit.of("  "),
      EditorState.tabSize.of(2),
    ],
  });
  if (vim && command) journalCommands.set(journal, command);
  return journal;
}
