import {
  Annotation,
  Compartment,
  EditorState,
  Prec,
  Text,
  Transaction,
  type ChangeSpec,
} from "@codemirror/state";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  isolateHistory,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { search, searchKeymap, searchPanelOpen, closeSearchPanel } from "@codemirror/search";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { completionStatus, acceptCompletion } from "@codemirror/autocomplete";
import { markdownLanguage } from "@workbench/markdown-editor/language";
import { safeSelection } from "@workbench/markdown-editor/selection";
import { cursor, yanked, watchVim } from "@workbench/markdown-editor";
import { Vim, vim } from "@replit/codemirror-vim";
import type { LoroEventBatch } from "loro-crdt/web";
import { livePreview, figures } from "./live";
import type { Media } from "./figures";
import { imageInput } from "./pictures";
import { shortcuts, type Links, pasteLink } from "./commands";
import type { Writing } from "./document";

const remote = Annotation.define<boolean>();
type Actions = {
  save: (close: boolean) => void;
  quit: () => void;
  changed: (local: boolean, instant: boolean) => void;
  notice: (message: string) => void;
  mode: (mode: string) => void;
  links: Links;
  pick: () => void;
  media: Media;
  images: (files: File[], pos?: number) => void;
};
const actions = new WeakMap<EditorView, Actions>();
Vim.defineEx("write", "w", (cm) => actions.get(cm.cm6)?.save(false));
Vim.defineEx("wq", undefined, (cm) => actions.get(cm.cm6)?.save(true));
Vim.defineEx("quit", "q", (cm) => actions.get(cm.cm6)?.quit());

export function editor(
  root: HTMLElement,
  writing: Writing,
  callbacks: Actions,
  source: boolean,
  useVim: boolean,
  selection?: { anchor: number; head: number },
) {
  const visual = new Compartment(),
    keys = new Compartment();
  const live = (raw: boolean) => (raw ? [] : [livePreview, pasteLink]);
  const vi = (enabled: boolean) => (enabled ? [vim(), yanked] : []);
  const initialized = Text.of(writing.value().split(/\r\n?|\n/));
  const restored = selection && safeSelection(initialized, selection.anchor, selection.head);
  const view = new EditorView({
    parent: root,
    state: EditorState.create({
      doc: initialized,
      selection: restored,
      extensions: [
        EditorView.contentAttributes.of({
          "aria-label": "Note",
          "aria-multiline": "true",
          spellcheck: "true",
          autocapitalize: "sentences",
        }),
        EditorView.lineWrapping,
        figures.of(callbacks.media),
        imageInput(callbacks.images, callbacks.media, callbacks.notice),
        placeholder("Write a note…"),
        drawSelection({ cursorBlinkRate: 1100 }),
        cursor,
        keys.of(Prec.highest(vi(useVim))),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              callbacks.save(false);
              return true;
            },
          },
          {
            key: "Mod-Enter",
            run: () => {
              callbacks.save(true);
              return true;
            },
          },
          { key: "Escape", run: (v) => searchPanelOpen(v.state) && closeSearchPanel(v) },
          {
            key: "Tab",
            run: (v) => completionStatus(v.state) === "active" && acceptCompletion(v),
          },
        ]),
        history(),
        search({ top: true }),
        shortcuts(callbacks.links, callbacks.pick),
        markdown({ base: markdownLanguage, pasteURLAsLink: false }),
        visual.of(live(source)),
        keymap.of([
          {
            key: "Tab",
            run: (v) => {
              const { doc, selection } = v.state;
              // Preserve keyboard escape from the editor outside indented lists.
              if (
                !selection.main.empty ||
                /^\s*(?:[-*+]|\d+\.) /.test(doc.lineAt(selection.main.from).text)
              )
                return indentMore(v);
              return false;
            },
            shift: (v) =>
              /^\s+/.test(v.state.doc.lineAt(v.state.selection.main.from).text) && indentLess(v),
          },
          ...searchKeymap,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const local = !update.transactions.some((t) => t.annotation(remote));
          if (local) {
            // CM and Loro's JS text API both use UTF-16 offsets.
            update.changes.iterChanges((a, b, at, _to, insert) => {
              if (b > a) writing.text.delete(at, b - a);
              if (insert.length)
                writing.text.insert(at, insert.sliceString(0, insert.length, "\n"));
            });
            writing.doc.commit();
          }
          const instant = update.transactions.some(
            (t) =>
              t.isUserEvent("undo") ||
              t.isUserEvent("redo") ||
              t.isUserEvent("input.paste") ||
              t.isUserEvent("delete.cut"),
          );
          callbacks.changed(local, instant);
        }),
      ],
    }),
  });
  if (restored)
    view.dispatch({ effects: EditorView.scrollIntoView(restored.head, { y: "nearest" }) });
  actions.set(view, callbacks);
  let unwatch = watchVim(view, callbacks.mode);
  const incoming = (batch: LoroEventBatch) => {
    if (batch.by !== "import") return;
    for (const event of batch.events) {
      if (event.target !== writing.text.id || event.diff.type !== "text") continue;
      let at = 0;
      const changes: ChangeSpec[] = [];
      for (const op of event.diff.diff) {
        if (op.insert !== undefined) changes.push({ from: at, insert: op.insert });
        if (op.delete) {
          changes.push({ from: at, to: at + op.delete });
          at += op.delete;
        }
        if (op.retain) at += op.retain;
      }
      if (changes.length)
        view.dispatch({
          changes,
          annotations: [
            remote.of(true),
            isolateHistory.of("full"),
            Transaction.addToHistory.of(false),
          ],
        });
    }
  };
  return {
    view,
    incoming,
    source(value: boolean) {
      view.dispatch({ effects: visual.reconfigure(live(value)) });
    },
    vim(value: boolean) {
      unwatch?.();
      view.dispatch({ effects: keys.reconfigure(Prec.highest(vi(value))) });
      unwatch = watchVim(view, callbacks.mode);
    },
    destroy() {
      unwatch?.();
      actions.delete(view);
      view.destroy();
    },
  };
}
export type Editor = ReturnType<typeof editor>;
