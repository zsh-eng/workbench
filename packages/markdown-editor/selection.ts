import { findClusterBreak, type Text } from "@codemirror/state";

// An offset saved in a different version of a note can now be halfway
// through an emoji, an accented letter, or a joined character. Restore a
// caret at its start, and expand a range outwards without reversing it.
export function safeSelection(doc: Text, anchor: number, head = anchor) {
  function snap(value: number, right: boolean) {
    const pos = Math.max(0, Math.min(doc.length, Math.trunc(value)));
    const line = doc.lineAt(pos);
    if (pos === line.from || pos === line.to) return pos;
    const offset = pos - line.from;
    const start = findClusterBreak(line.text, offset + 1, false);
    return line.from + (right && start !== offset ? findClusterBreak(line.text, start) : start);
  }
  const start = snap(anchor, anchor > head);
  return { anchor: start, head: anchor === head ? start : snap(head, head > anchor) };
}
