import { describe, expect, it } from "vitest";
import { readComments } from "@/v2/behaviors/markdown-comments";
import { commentOnSelection, type SelectedWords } from "@/v2/behaviors/selection-comment";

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
