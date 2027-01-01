import { markdownLanguage as original } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { editableMarkdown } from "@workbench/markdown-live/fences";
import { expect, test } from "vite-plus/test";

function tokens(state: EditorState) {
  const tree = ensureSyntaxTree(state, state.doc.length, 2000);
  if (!tree) throw Error("Missing Markdown tree");
  const nodes: [string, number, number][] = [];
  tree.iterate({
    enter({ name, from, to }) {
      nodes.push([name, from, to]);
    },
  });
  return nodes;
}

test("desktop prose skipping preserves GFM positions across short-note edits", () => {
  const fragments = [
    " text between the marks and a long stretch of prose ",
    " **bold** ",
    " _word_",
    "[click](https://a.example)",
    "https://user@host.test/foo",
    "www.example.org/path",
    "user_name+tag@foo.example",
    "mailto:a@b.test",
    "xmpp:a@b.test",
    "![pic](a.png)",
    "<a>link</a>",
    "&amp;",
    "🌊い",
    "  \n",
    "\\*escape",
    " ~~strike~~",
    "`foo`",
    "\n\n- [ ] task ",
    "\n\n> quote ",
    "\n\n# Heading\n\n",
    "\n\n| first | last |\n| --- | --- |\n| a | b |\n\n",
  ];
  let seed = 3425;
  const pick = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  for (let i = 0; i < 80; i++) {
    const doc = Array.from({ length: 16 }, () => fragments[pick(fragments.length)]).join("");
    const changes = { from: pick(doc.length + 1), insert: fragments[pick(fragments.length)] };
    const a = EditorState.create({ doc, extensions: original });
    const b = EditorState.create({ doc, extensions: editableMarkdown });
    expect(tokens(b)).toEqual(tokens(a));
    expect(tokens(b.update({ changes }).state)).toEqual(tokens(a.update({ changes }).state));
  }
});
