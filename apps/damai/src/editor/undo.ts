import type { EditorState, Extension, Text } from "@codemirror/state";
import { historyField, redoDepth, undoDepth } from "@codemirror/commands";

// Keep only CodeMirror's immutable undo field. A whole EditorState would retain
// the old pane's plugins, event handlers and rendered widgets. This cache is
// per workspace, never serialized or sent to another tab or a sync peer.
export class UndoMemory {
  private stored = new Map<string, { doc: Text; value: unknown }>();
  private total = 0;
  private take(key: string) {
    const item = this.stored.get(key);
    if (item) {
      this.stored.delete(key);
      this.total -= item.doc.length;
    }
    return item;
  }
  remember(pane: string, file: string, state: EditorState) {
    const key = pane + "/" + file;
    this.take(key);
    if (!undoDepth(state) && !redoDepth(state)) return;
    const doc = state.doc;
    if (doc.length > 1_000_000) return;
    this.stored.set(key, { doc, value: state.field(historyField) });
    this.total += doc.length;
    while (this.stored.size > 16 || this.total > 4_000_000)
      this.take(this.stored.keys().next().value!);
  }
  resume(pane: string, file: string, doc: Text): Extension {
    const item = this.take(pane + "/" + file);
    // A remote update or another editor may have written to this note while
    // the pane was unmounted. Never apply undo offsets to different text.
    return item?.doc.eq(doc) ? historyField.init(() => item.value) : [];
  }
}
