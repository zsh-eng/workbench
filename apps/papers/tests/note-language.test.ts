import { expect, it } from "vite-plus/test";
import { markdown, markdownLanguage as original } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { markdownLanguage } from "@workbench/markdown-editor/language";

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

const sentence = "A vessel came across the water from the west. ";
const examples = [
  "# Field notes with *emphasis* and **heavy** type",
  sentence + "see www.example.org/a_(page) and https://example.org/f?q=1_2.",
  sentence + "mail user_name+lab@example.org or mailto:test+one@example.org.",
  sentence + "chat xmpp:crew@ship.test/radio or <https://example.org/>.",
  sentence + "one@bar.edu, two.foo+tag@example.org; [e_mail@lab.net](mailto:help@lab.net).",
  sentence + "see https://user@host.test/f@i and *em* before name@site.test.",
  sentence + "a [link](papers-image:id) or ![alt](example.svg).",
  sentence + "a [citation][one] and <i title='Light'>beacon</i>.",
  sentence + "\\*literal\\* and `**code**`, &amp; then two spaces.  \nHard break.",
  sentence + "\\[literal\\] and a backslash break.\\\nNext line.",
  sentence + "~~strike~~, ^up^, ~down~, :wave:, 航海 👩🏽‍🚀 and _text_.",
  "> " + sentence + "**nested quote**",
  "- [x] " + sentence + "lookout",
  "Ship | Course\n--- | ---\n" + sentence + " | southwest",
  "[one]: https://example.org",
].join("\n\n");

for (const nested of [false, true]) {
  it(
    "keeps the original GFM tree across large edits" + (nested ? " with HTML support" : ""),
    () => {
      function start(base: typeof original) {
        const extensions = nested ? markdown({ base, pasteURLAsLink: false }) : base;
        return EditorState.create({ extensions });
      }
      let reference = start(original),
        edited = start(markdownLanguage);
      const change = (from: number, to: number, insert: string) => {
        const changes = { from, to, insert };
        reference = reference.update({ changes }).state;
        edited = edited.update({ changes }).state;
        expect(tokens(edited)).toEqual(tokens(reference));
      };
      const long = (sentence.repeat(12) + "\n\n").repeat(140);
      change(0, 0, long + examples);
      const url = edited.doc.toString().indexOf("www.");
      change(url, url + 4, "user_name@");
      change(url, url + 10, "http://");
      change(url, url, "\\");
      change(long.length, long.length, "```md\n");
      change(long.length, long.length + 6, "");
      change(0, long.length, "");
    },
  );
}

it("only bypasses plain character probes in long editor documents", () => {
  function probes(doc: string) {
    let count = 0;
    const language = markdown({
      base: markdownLanguage,
      extensions: {
        parseInline: [
          {
            name: "Count",
            before: "Escape",
            parse() {
              count++;
              return -1;
            },
          },
        ],
      },
    });
    tokens(EditorState.create({ doc, extensions: language }));
    return count;
  }
  expect(probes(sentence.trim())).toBe(sentence.trim().length);
  expect(probes(sentence.repeat(2000))).toBe(0);
  expect(probes(sentence.repeat(2000) + "user_name@sea.test")).toBeLessThan(10);
});
