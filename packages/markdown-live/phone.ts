import type { EditorView } from "@codemirror/view";
export const writers = new WeakMap<EditorView, (at?: number) => boolean>();

// Widget edit buttons and new-note autofocus know the source offset already.
export function editOnPhone(view: EditorView, at?: number) {
  return writers.get(view)?.(at) ?? false;
}
