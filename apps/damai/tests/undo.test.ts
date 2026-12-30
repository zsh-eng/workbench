import { expect, it } from "vite-plus/test";
import { ChangeSet, EditorState } from "@codemirror/state";
import { history, undo, redo, undoDepth } from "@codemirror/commands";
import { UndoMemory } from "../src/editor/undo";

it("maps an inactive tab's undo and redo past insertions by other views of this note", () => {
  const cache = new UndoMemory();
  let state = EditorState.create({ doc: "pool", extensions: history() }).update({
    changes: { from: 4, insert: "!" },
  }).state;
  const operate = (action: typeof undo) => {
    expect(
      action({
        state,
        dispatch: (tr) => {
          state = tr.state;
        },
      }),
    ).toBe(true);
  };
  const insert = (text: string) => {
    cache.remember("p", "tab", state, "sea");
    const change = ChangeSet.of({ from: 0, insert: text }, state.doc.length);
    cache.map("unrelated", change);
    cache.map("sea", change);
    const doc = change.apply(state.doc);
    state = EditorState.create({ doc, extensions: [history(), cache.resume("p", "tab", doc)] });
  };
  insert("the ");
  insert("At ");
  operate(undo);
  expect(state.doc.toString()).toBe("At the pool");
  insert("🦘 ");
  operate(redo);
  expect(state.doc.toString()).toBe("🦘 At the pool!");
  cache.remember("p", "tab", state, "sea");
  const mismatch = EditorState.create({ doc: "another file" });
  expect(
    undoDepth(
      EditorState.create({
        doc: mismatch.doc,
        extensions: [history(), cache.resume("p", "tab", mismatch.doc)],
      }),
    ),
  ).toBe(0);
});
