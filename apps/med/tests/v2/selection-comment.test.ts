import { describe, expect, it } from "vite-plus/test";
import { readComments } from "@/v2/behaviors/markdown-comments";
import {
  commentOnSelection,
  earlierPlaces,
  type SelectedWords,
} from "@/v2/behaviors/selection-comment";

const you = { author: "You", at: "6 Dec 11:00", body: "Why?" };
const TEXT = [
  "# A title",
  "",
  "A host keeps one **live** process for each state folder, and one more",
  "for each *other* folder. See [the docs](https://example.com/a) and `code here`.",
  "",
  "- one item with one word",
  "- a second item",
  "",
].join("\n");
const paragraph = (words: string, earlier = 0): SelectedWords => ({
  start: 3,
  end: 4,
  words,
  earlier,
});
const marked = (edit: ReturnType<typeof commentOnSelection>) => {
  if (!edit.ok) throw new Error(edit.reason);
  return readComments(edit.markdown).threads.find((thread) => thread.id === edit.id)!.words;
};

describe("a comment on the words that the reader selected", () => {
  it("marks plain words, where they are in the file", () => {
    const edit = commentOnSelection(TEXT, paragraph("process for each state folder"), you);
    expect(marked(edit)).toBe("process for each state folder");
    expect(edit.ok && edit.markdown.split("\n")[2]).toBe(
      "A host keeps one **live** process for each state folder[^c1], and one more".replace(
        "process for each state folder[^c1]",
        "[process for each state folder][^c1]",
      ),
    );
  });

  it("takes the words as the page shows them: across a line end, with one space", () => {
    expect(marked(commentOnSelection(TEXT, paragraph("one more for each"), you))).toBe(
      "one more\nfor each",
    );
  });

  it("marks the second place of words that are there twice", () => {
    const edit = commentOnSelection(TEXT, paragraph("for each", 1), you);
    expect(edit.ok && edit.markdown.split("\n")[3]).toMatch(
      /^\[for each\]\[\^c1\] \*other\* folder/,
    );
    expect(commentOnSelection(TEXT, paragraph("for each", 2), you)).toMatchObject({ ok: false });
  });

  it("takes the marks of styled words with the words", () => {
    // The mark can be inside the bold words: the narrowest change wins.
    const bold = commentOnSelection(TEXT, paragraph("live"), you);
    expect(bold.ok && bold.markdown).toContain("one **[live][^c1]** process");
    expect(marked(commentOnSelection(TEXT, paragraph("one live process"), you))).toBe(
      "one **live** process",
    );
    expect(marked(commentOnSelection(TEXT, paragraph("other folder"), you))).toBe("*other* folder");
    // Half of the bold words: the mark takes the bold words whole, or the edit is refused.
    const half = commentOnSelection(
      TEXT.replace("**live**", "**live long**"),
      paragraph("long process"),
      you,
    );
    expect(half).toMatchObject({ ok: false });
  });

  it("marks a link whole, and refuses a part of it and words in code", () => {
    expect(marked(commentOnSelection(TEXT, paragraph("See the docs and"), you))).toBe(
      "See [the docs](https://example.com/a) and",
    );
    expect(commentOnSelection(TEXT, paragraph("the docs"), you)).toMatchObject({ ok: true });
    expect(commentOnSelection(TEXT, paragraph("docs and"), you)).toMatchObject({ ok: false });
    expect(commentOnSelection(TEXT, paragraph("code"), you)).toMatchObject({ ok: false });
  });

  it("marks words of a list item and of a heading", () => {
    expect(
      marked(commentOnSelection(TEXT, { start: 6, end: 7, words: "one word", earlier: 0 }, you)),
    ).toBe("one word");
    expect(
      marked(commentOnSelection(TEXT, { start: 1, end: 1, words: "title", earlier: 0 }, you)),
    ).toBe("title");
  });

  it("marks words inside words that have a comment, and beside them", () => {
    const first = commentOnSelection(
      TEXT,
      paragraph("one live process for each state folder"),
      you,
    );
    if (!first.ok) throw new Error(first.reason);
    const inner = commentOnSelection(first.markdown, paragraph("state folder"), you);
    expect(marked(inner)).toBe("state folder");
    expect(inner.ok && inner.id).toBe("c2");
    const beside = commentOnSelection(first.markdown, paragraph("and one more"), you);
    expect(marked(beside)).toBe("and one more");
    // Words that start inside the first comment and end outside it cannot be marked.
    expect(commentOnSelection(first.markdown, paragraph("folder, and one"), you)).toMatchObject({
      ok: false,
    });
  });

  const one = (text: string, words: string, earlier = 0, options = {}) => {
    const lines = text.trimEnd().split("\n");
    // The block is the lines up to the first blank line.
    const end = lines.findIndex((line) => line.trim() === "");
    return commentOnSelection(
      text,
      { start: 1, end: end < 0 ? lines.length : end, words, earlier },
      you,
      options,
    );
  };
  const lineOf = (edit: ReturnType<typeof commentOnSelection>, line = 0) => {
    if (!edit.ok) throw new Error(edit.reason);
    return edit.markdown.split("\n")[line];
  };

  it("puts no mark in code or in a formula", () => {
    const indented = "Para.\n\n    npm run build --line\n";
    expect(
      commentOnSelection(indented, { start: 3, end: 3, words: "build", earlier: 0 }, you),
    ).toMatchObject({ ok: false, reason: "A mark cannot be in code." });
    expect(one("Let $a+b$ be the sum.\n", "a+b")).toMatchObject({ ok: false });
    expect(one("$$\nx^2 + y^2\n$$\n", "y^2")).toMatchObject({ ok: false });
    expect(one("```js\nconst a = 1;\n```\n", "const")).toMatchObject({ ok: false });
    // Inline code whole, among the words, is words.
    expect(lineOf(one("Set the `radius` token and more.\n", "the radius token"))).toBe(
      "Set [the `radius` token][^c1] and more.",
    );
    expect(lineOf(one("Let $a+b$ be the sum.\n", "be the sum"))).toBe(
      "Let $a+b$ [be the sum][^c1].",
    );
  });

  it("marks the selected place of words that are there many times", () => {
    expect(lineOf(one("[abc](abc) abc abc\n", "abc", 2))).toBe("[abc](abc) abc [abc][^c1]");
    expect(lineOf(one("[abc](abc) abc abc\n", "abc", 1))).toBe("[abc](abc) [abc][^c1] abc");
    expect(lineOf(one("[abc](abc) abc abc\n", "abc", 0))).toBe("[[abc][^c1]](abc) abc abc");
    const note = "Text[^note] a cat. 1 a cat\n\n[^note]: A note.\n";
    expect(lineOf(one(note, "a cat", 0))).toBe("Text[^note] [a cat][^c1]. 1 a cat");
    expect(lineOf(one(note, "a cat", 1))).toBe("Text[^note] a cat. 1 [a cat][^c1]");
  });

  it("keeps matching words in separate columns distinct from words on two lines", () => {
    const table = "<table><tr><td>A<br>B</td><td>AB</td><td>A B</td></tr></table>";
    expect(lineOf(one(table, "AB"))).toBe(table.replace("<td>AB", "<td>[AB][^c1]"));
    expect(lineOf(one(table, "A B", 1))).toBe(table.replace("<td>A B", "<td>[A B][^c1]"));
    expect(lineOf(one(table, "A\nB"))).toBe(table.replace("A<br>B", "[A<br>B][^c1]"));
    const cells = "<table><tr><td>A</td><td>B</td><td>AB</td></tr></table>";
    expect(lineOf(one(cells, "AB"))).toContain("<td>[AB][^c1]</td>");
    expect(one(cells, "A\nB")).toMatchObject({ ok: false });
    const md = "| Start | Target |\n|---|---|\n| A<br>B | AB |";
    expect(lineOf(one(md, "AB"), 2)).toBe("| A<br>B | [AB][^c1] |");
    expect(lineOf(one("Press <kbd>Esc</kbd> to return.", "Esc"))).toBe(
      "Press <kbd>[Esc][^c1]</kbd> to return.",
    );
  });

  it("refuses a mark that changes what the block is", () => {
    expect(one("Mail me@example.com or call.\n", "example")).toMatchObject({ ok: false });
    expect(one("See [[Project Plan]] now.\n", "Plan", 0, { wikiLinks: true })).toMatchObject({
      ok: false,
    });
    const quote = "> first that\n>\n> second one\n";
    expect(
      commentOnSelection(quote, { start: 1, end: 3, words: "that second", earlier: 0 }, you),
    ).toMatchObject({ ok: false });
    const list = "- one\n   - nested one\n   - nested two\n";
    expect(
      commentOnSelection(
        list,
        { start: 1, end: 3, words: "nested one nested two", earlier: 0 },
        you,
      ),
    ).toMatchObject({ ok: false });
    expect(
      commentOnSelection(list, { start: 1, end: 3, words: "nested two", earlier: 0 }, you),
    ).toMatchObject({ ok: true });
  });

  it("marks words beside a link, a comment, a footnote and an entity", () => {
    const link = "See [the docs](https://example.com/and) and more.\n";
    expect(lineOf(one(link, "and"))).toBe(
      "See [the docs](https://example.com/and) [and][^c1] more.",
    );
    // Words that start outside a link and end at its last word take the link whole.
    expect(lineOf(one(link, "See the docs"))).toBe(
      "[See [the docs](https://example.com/and)][^c1] and more.",
    );
    expect(lineOf(one(link, "the docs and"))).toBe(
      "See [[the docs](https://example.com/and) and][^c1] more.",
    );
    const commented =
      "Keep one [state folder][^c1], and more can hold.\n\n[^c1]: **You** · now\n    A.\n";
    expect(lineOf(one(commented, "and more"))).toBe(
      "Keep one [state folder][^c1], [and more][^c2] can hold.",
    );
    // Words that hold a comment whole, and words that end at its last word.
    expect(lineOf(one(commented, "one state folder, and"))).toBe(
      "Keep [one [state folder][^c1], and][^c2] more can hold.",
    );
    expect(lineOf(one(commented, "one state folder"))).toBe(
      "Keep [one [state folder][^c1]][^c2], and more can hold.",
    );
    const note = "The second[^note] claim here &lt; that &amp; this.\n\n[^note]: A note.\n";
    expect(lineOf(one(note, "claim here"))).toBe(
      "The second[^note] [claim here][^c1] &lt; that &amp; this.",
    );
    expect(lineOf(one(note, "that & this"))).toBe(
      "The second[^note] claim here &lt; [that &amp; this][^c1].",
    );
    expect(lineOf(one("2. 2 eggs\n", "2 eggs"))).toBe("2. [2 eggs][^c1]");
    expect(lineOf(one("- [x] x marks the spot\n", "x marks"))).toBe(
      "- [x] [x marks][^c1] the spot",
    );
    expect(lineOf(one("A ~~**struck**~~ word.\n", "struck word"))).toBe(
      "A [~~**struck**~~ word][^c1].",
    );
  });

  it("counts the places of the words before the selection, as the page shows them", () => {
    expect(earlierPlaces("A host keeps one live process ", "for each")).toBe(0);
    expect(earlierPlaces("one for each folder, and one more\n", "for  each")).toBe(1);
    // The words start one character before the selection too.
    expect(earlierPlaces("a", "aa")).toBe(1);
    expect(earlierPlaces("for each ", "  ")).toBe(0);
  });

  it("refuses words that are not in the block, and keeps a file's line ends", () => {
    expect(commentOnSelection(TEXT, paragraph("no such words"), you)).toMatchObject({ ok: false });
    expect(commentOnSelection(TEXT, { ...paragraph("live"), start: 2, end: 2 }, you)).toMatchObject(
      {
        ok: false,
      },
    );
    const edit = commentOnSelection(TEXT.replaceAll("\n", "\r\n"), paragraph("state folder"), you);
    expect(edit.ok && edit.markdown.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(marked(edit)).toBe("state folder");
  });
});
