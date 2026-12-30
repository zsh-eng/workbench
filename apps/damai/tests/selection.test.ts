import { Text } from "@codemirror/state";
import { safeSelection } from "@workbench/markdown-editor/selection";
import { expect, it } from "vite-plus/test";

it("restores carets and directed ranges on whole graphemes, including after a newline", () => {
  for (const glyph of ["🌊", "E\u0301", "👩🏽‍💻", "🇸🇬", "🏔️"]) {
    const doc = Text.of(["Tide", "a" + glyph + "b"]);
    const from = doc.line(2).from + 1;
    const to = from + glyph.length;
    expect(safeSelection(doc, from, to)).toEqual({ anchor: from, head: to });
    for (let i = from + 1; i < to; i++) {
      expect(safeSelection(doc, i)).toEqual({ anchor: from, head: from });
      expect(safeSelection(doc, from, i)).toEqual({ anchor: from, head: to });
      expect(safeSelection(doc, to, i)).toEqual({ anchor: to, head: from });
      expect(safeSelection(doc, i, from)).toEqual({ anchor: to, head: from });
    }
  }
  expect(safeSelection(Text.of(["abc"]), 100, -1)).toEqual({ anchor: 3, head: 0 });
});
