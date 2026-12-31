import {
  EditorState,
  Transaction,
  type ChangeSet,
  type Extension,
  type Text,
} from "@codemirror/state";
import { historyField, isolateHistory, redoDepth, undoDepth } from "@codemirror/commands";

// Keep only CodeMirror's immutable undo field. A whole EditorState would retain
// the old pane's plugins, event handlers and rendered widgets. This cache is
// per workspace, never serialized or sent to another tab or a sync peer.
export class UndoMemory {
  private stored = new Map<
    string,
    { doc: Text; value: unknown; file: string; changes?: ChangeSet }
  >();
  private total = 0;
  private take(key: string) {
    const item = this.stored.get(key);
    if (item) {
      this.stored.delete(key);
      this.total -= item.doc.length;
    }
    return item;
  }
  // An inactive editor owns no DOM or plugins. Compose remote deltas
  // until it wakes up, then let CodeMirror map its own undo/redo events.
  map(file: string, changes: ChangeSet) {
    if (changes.empty || !this.stored.size) return;
    for (const [key, item] of this.stored) {
      if (item.file !== file) continue;
      if (
        changes.newLength > 1_000_000 ||
        (item.changes?.newLength ?? item.doc.length) !== changes.length
      ) {
        this.take(key);
        continue;
      }
      item.changes = item.changes?.compose(changes) ?? changes;
    }
  }
  move(pane: string, tab: string, destination: string, target: string) {
    const was = pane + "/" + tab,
      next = destination + "/" + target;
    if (was === next) return;
    const item = this.take(was);
    this.take(next);
    if (item) {
      this.stored.set(next, item);
      this.total += item.doc.length;
    }
  }
  remember(pane: string, tab: string, state: EditorState, file: string) {
    const key = pane + "/" + tab;
    this.take(key);
    if (!undoDepth(state) && !redoDepth(state)) return;
    const doc = state.doc;
    if (doc.length > 1_000_000) return;
    this.stored.set(key, { doc, file, value: state.field(historyField) });
    this.total += doc.length;
    while (this.stored.size > 16 || this.total > 4_000_000)
      this.take(this.stored.keys().next().value!);
  }
  resume(pane: string, tab: string, doc: Text): Extension {
    const item = this.take(pane + "/" + tab);
    if (!item) return [];
    if (!item.changes) return item.doc.eq(doc) ? historyField.init(() => item.value) : [];
    // Fail closed if the buffer was evicted or the document has been
    // replaced while this view slept. Never restore against stale offsets.
    const initial = item.value;
    const mapped = EditorState.create({
      doc: item.doc,
      extensions: historyField.init(() => initial),
    }).update({
      changes: item.changes,
      annotations: [isolateHistory.of("full"), Transaction.addToHistory.of(false)],
    }).state;
    if (!mapped.doc.eq(doc)) return [];
    const value = mapped.field(historyField);
    return historyField.init(() => value);
  }
}
