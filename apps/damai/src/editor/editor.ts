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
import {
  Vim,
  cancelVimSearch,
  editorSelection,
  watchVim,
  vimEditing,
} from "@workbench/markdown-editor";
import { safeSelection } from "@workbench/markdown-editor/selection";
import type { SettingsValue } from "../shell/workspace";
import type { Controller } from "../shell/controller";
import { pulse } from "../shell/navigation";
import { appleWriteAtPoint } from "../design/platform";
import { agentLayers } from "./agent-layer";
import { header, headerText, liveProperties, showProperties } from "./header";
import { mirrored } from "./documents";
import { blockCompletion, quickBlock } from "./blocks";
import { livePreview, completionMenu } from "@workbench/markdown-live/live";
import { markdownInput, markdownSupport } from "@workbench/markdown-live/markdown";

import { editableMarkdown } from "@workbench/markdown-live/fences";
import { theme } from "@workbench/markdown-live/theme";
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

type JournalCommand = "write" | "quit" | "wq" | "formatcode" | "formatnote";
const journalCommands = new WeakMap<EditorView, (action: JournalCommand) => void>();
const running = new WeakMap<EditorView, { c: Controller; pane: string; tab: string }>();
for (const [name, short, id] of [
  ["write", "w", "editor.save"],
  ["format", undefined, "editor.formatNote"],
  ["formatcode", undefined, "editor.formatCode"],
  ["formatnote", undefined, "editor.formatNote"],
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
      if (
        name === "write" ||
        name === "quit" ||
        name === "formatcode" ||
        name === "formatnote" ||
        name === "format"
      )
        queueMicrotask(() => action(name === "format" ? "formatnote" : name));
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
  Prec.highest(
    keymap.of([
      { key: "Enter", run: quickBlock },
      { key: "Tab", run: quickBlock },
    ]),
  ),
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
    indentUnit.of(" ".repeat(settings.tabSize)),
    EditorState.tabSize.of(settings.tabSize),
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
  const properties = liveProperties(c.w.error);
  const native = !!appleWriteAtPoint();
  const touch = matchMedia("(pointer:coarse)").matches;
  const local = livePreview({
    ...c.live(entry),
    completions: touch || native ? [] : [blockCompletion],
    proseStart: (state) => {
      const prefix = state.field(header);
      return prefix ? prefix.length + 1 : 0;
    },
  });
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
  const formatted = (s: SettingsValue) =>
    s.live || s.reading
      ? [local, showProperties.of(true)]
      : touch || native
        ? []
        : completionMenu(blockCompletion);
  let current = c.settings;
  let timer: number | undefined;
  const prefix = !initial && (current.live || current.reading) ? headerText(buffer.doc) : "";
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: buffer.doc,
      selection: initial
        ? safeSelection(buffer.doc, initial.anchor, initial.head)
        : prefix && prefix.length < buffer.doc.length
          ? { anchor: prefix.length + 1 }
          : undefined,
      extensions: [
        theme,
        header,
        properties.extension,
        EditorView.scrollMargins.of(() =>
          c.w.state.mobile && !c.w.state.zen ? { top: 68, bottom: 90 } : {},
        ),
        opts.of(options(current, "Note", native)),
        placeholder("Start writing…"),
        mode.of(input(current)),
        rich.of(formatted(current)),
        native || touch ? markdownSupport : editableMarkdown,
        history(),
        c.undoMemory.resume(pane, tab, buffer.doc),
        bracketMatching(),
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
  const detachProperties = properties.attach(view);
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
        next.tabSize !== current.tabSize ||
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
      detachProperties();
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
  const preferences = new Compartment();
  const vim = Prec.highest(vimEditing());
  const rich = livePreview(
    { embed: async () => undefined, search: async () => [], follow: () => {} },
    true,
  );
  const configured = (s: SettingsValue, phone: boolean) => [
    options({ ...s, reading: readOnly, wrap: true, lineNumbers: false }, "Document body"),
    !phone && !readOnly ? [s.vim ? vim : [], editorSelection, completionMenu(blockCompletion)] : [],
    s.live || readOnly ? rich : [],
    phone ? markdownSupport : editableMarkdown,
  ];
  const view = new EditorView({
    parent,
    doc: text,
    extensions: [
      theme,
      preferences.of(configured(settings, mobile)),
      placeholder("Start writing…"),
      readOnly
        ? [EditorState.changeFilter.of((tr) => !tr.docChanged)]
        : [
            writing(),
            EditorView.updateListener.of((u) => {
              if (u.docChanged) changed();
            }),
          ],
      history(),
      bracketMatching(),
    ],
  });
  if (command) journalCommands.set(view, command);
  let stop = watchVim(view, () => {});
  return {
    view,
    configure(next: SettingsValue, phone: boolean) {
      // A parked draft keeps the same document, history and selection.
      const changeMode = !readOnly && (next.vim && !phone) !== !!stop;
      if (changeMode && stop) {
        cancelVimSearch(view);
        stop();
      }
      view.dispatch({ effects: preferences.reconfigure(configured(next, phone)) });
      if (changeMode) stop = watchVim(view, () => {});
    },
    destroy() {
      stop?.();
      journalCommands.delete(view);
      view.destroy();
    },
  };
}
