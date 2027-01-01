import { Annotation, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Controller } from "../shell/controller";
import type { Entry } from "../vault/types";
import { editorTheme } from "./editor";
import { livePreview } from "@workbench/markdown-live/live";
import { markdownSupport } from "@workbench/markdown-live/markdown";

const load = Annotation.define<boolean>();

// An isolated view has no input, undo, synchronization or editor registration.
// Never check out a frontier on the note that the user is editing.
export function historyPreview(parent: HTMLElement, c: Controller, entry: Entry) {
  const source = c.live(entry);
  const view = new EditorView({
    parent,
    doc: entry.text,
    extensions: [
      editorTheme,
      EditorView.theme({
        ".cm-content [role=link]": { cursor: "text" },
      }),
      markdownSupport,
      EditorView.lineWrapping,
      // Keep the changed line between the close button and the overlaid dial.
      // The surrounding stage already excludes the device's safe area.
      EditorView.scrollMargins.of(() =>
        c.w.state.mobile ? { top: 50, bottom: window.innerHeight <= 520 ? 110 : 144 } : {},
      ),
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.contentAttributes.of({ "aria-label": "Version preview", "aria-readonly": "true" }),
      EditorState.changeFilter.of((tr) => !tr.docChanged || !!tr.annotation(load)),
      livePreview({ ...source, follow: () => {}, preview: undefined, invalidate: undefined }, true),
    ],
  });
  // A history visit starts at the live reading position. The surrounding
  // rails can change the wrap width, so preserve a text anchor and offset.
  const live = c.w.active === entry.id ? c.view : undefined;
  if (live && live.scrollDOM.scrollTop > 1) {
    const top = live.scrollDOM.scrollTop;
    const anchor = live.lineBlockAtHeight(Math.max(0, top - live.documentPadding.top));
    const position = Math.min(anchor.from, view.state.doc.length);
    view.dispatch({
      effects: EditorView.scrollIntoView(position, {
        y: "start",
        yMargin: anchor.top + live.documentPadding.top - top,
      }),
    });
  }
  let prior = entry.text;
  return {
    // A breakpoint can replace the surrounding chrome during a history
    // visit. Move the existing view so the chosen revision never flashes live.
    attach(host: HTMLElement) {
      if (view.dom.parentElement === host) return;
      host.append(view.dom);
      view.requestMeasure();
    },
    destroy: () => view.destroy(),
    present(text: string) {
      if (text === prior) return;
      // Leave shared blocks (especially illustrations) mounted. Stop exactly
      // where the bodies diverge, even when entire paragraphs repeat.
      let left = 0;
      const end = Math.min(prior.length, text.length);
      while (left < end && prior.charCodeAt(left) === text.charCodeAt(left)) left++;
      let a = prior.length,
        b = text.length;
      while (a > left && b > left && prior.charCodeAt(a - 1) === text.charCodeAt(b - 1)) {
        a--;
        b--;
      }
      view.dispatch({
        changes: { from: left, to: a, insert: text.slice(left, b) },
        annotations: load.of(true),
        effects: EditorView.scrollIntoView(left, {
          y: "nearest",
          yMargin: c.w.state.mobile ? 18 : 54,
        }),
      });
      prior = text;
    },
  };
}
