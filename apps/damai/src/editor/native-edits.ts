import { ChangeSet, Text } from "@codemirror/state";

export type Replacement = { from: number; removed: string; inserted: string };

function boundary(doc: Text, at: number) {
  return (
    Number.isSafeInteger(at) &&
    at >= 0 &&
    at <= doc.length &&
    (at === doc.length || !/[\udc00-\udfff]/.test(doc.sliceString(at, at + 1)))
  );
}

// TextKit owns the selection, composition and undo stack until Done.
// Keep edits from other views in a separate mapping. A deletion in the
// native view must never delete a concurrent insertion the writer hasn't
// seen. All offsets here are UTF-16, just like NSTextStorage and CodeMirror.
export class NativeEdits {
  constructor(
    readonly visible: Text,
    readonly remote = ChangeSet.empty(visible.length),
    readonly complete = true,
  ) {}
  receive(changes: ChangeSet) {
    // IMEs sometimes deliver the two halves of an emoji as distinct
    // sections or even separate transactions. Normalize the composed
    // change against the last *complete* native document. A temporary
    // lone surrogate must not absorb an unrelated neighbor.
    const combined = this.remote.compose(changes);
    const before = this.visible;
    let split = false;
    combined.iterChanges((from, to, _start, _end, insert) => {
      if (!boundary(before, from) || !boundary(before, to) || !insert.toString().isWellFormed())
        split = true;
    }, true);
    if (!split) return new NativeEdits(before, combined);
    const after = combined.apply(before);
    if (!after.toString().isWellFormed()) return new NativeEdits(before, combined, false);
    // Join sections only across a split scalar. A nearby insertion and
    // replacement may be adjacent but still leave a meaningful cursor
    // position between them.
    const cuts: { from: number; to: number; start: number; end: number }[] = [];
    combined.iterChanges((from, to, start, end) => {
      const last = cuts.at(-1);
      if (last?.to === from && (!boundary(before, from) || !boundary(after, start))) {
        last.to = to;
        last.end = end;
      } else cuts.push({ from, to, start, end });
    }, true);
    const edits = cuts.map(({ from, to, start, end }) => {
      if (!boundary(before, from)) {
        from--;
        start--;
      }
      if (!boundary(before, to)) {
        to++;
        end++;
      }
      return { from, to, insert: after.slice(start, end) };
    });
    return new NativeEdits(before, ChangeSet.of(edits, before.length));
  }
  apply(edits: Replacement[], length: number) {
    if (!this.complete) throw Error("Wait for the shared editor to finish composing.");
    let visible = this.visible;
    let local = ChangeSet.empty(visible.length);
    for (const { from, removed, inserted } of edits) {
      const to = from + removed.length;
      if (
        !boundary(visible, from) ||
        !boundary(visible, to) ||
        visible.sliceString(from, to) !== removed ||
        !inserted.isWellFormed() ||
        inserted.includes("\r")
      )
        throw Error("The note no longer matches the text in the editor.");
      if (removed === inserted) continue;
      const edit = ChangeSet.of({ from, to, insert: inserted }, visible.length);
      visible = edit.apply(visible);
      local = local.compose(edit);
    }
    if (visible.length !== length) throw Error("Incomplete native edit.");
    // A concurrent insertion at the same gap arrived in Damai first.
    const changes = local.map(this.remote);
    return { changes, next: new NativeEdits(visible, this.remote.map(local, true)) };
  }
  selection(start: number, end: number) {
    if (
      !this.complete ||
      start > end ||
      !boundary(this.visible, start) ||
      !boundary(this.visible, end)
    )
      return;
    const anchor = this.remote.mapPos(start, 1);
    return { anchor, head: start === end ? anchor : Math.max(anchor, this.remote.mapPos(end, -1)) };
  }
}
