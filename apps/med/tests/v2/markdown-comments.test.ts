import { describe, expect, it } from "vite-plus/test";
import {
  parseMarkdown,
  textOf,
  type MarkdownElement,
  type MarkdownNode,
} from "@/v2/behaviors/markdown";
import {
  MARK,
  addBlockComment,
  addComment,
  addReply,
  readComments,
  removeComment,
  setResolved,
} from "@/v2/behaviors/markdown-comments";

const FILE = [
  "# Plan",
  "",
  "A host keeps [one **live** process for each state folder][^c1], and",
  "[a second mark with a [link](https://example.com)][^c2] too.",
  "",
  "```diff",
  "src/host/thread-store.ts",
  "```",
  "",
  "[^c3]",
  "",
  "The end.",
  "",
  "[^c1]: **You** · 6 Dec 09:14",
  "    Does an agent keep the mark?",
  "",
  "    **Claude** · 6 Dec 09:20",
  "    It does.",
  "",
  "    A second paragraph.",
  "",
  "[^c2]: resolved · **You** · 5 Dec 17:02",
  "    Old.",
  "",
  "[^c3]: src/host/thread-store.ts:45 · **You** · 6 Dec 10:05",
  "    > await rename(draft, file);",
  "",
  "    Is the rename one step?",
  "",
].join("\n");

const you = { author: "You", at: "6 Dec 11:00", body: "A new question." };
const ok = (edit: ReturnType<typeof addComment>) => {
  if (!edit.ok) throw new Error(edit.reason);
  return edit;
};
const elements = (nodes: readonly MarkdownNode[]): MarkdownElement[] =>
  nodes.flatMap((node) => (node.type === "element" ? [node, ...elements(node.children)] : []));

describe("comments that live in a Markdown file", () => {
  it("reads each thread: its words, its messages, its state, its line of code", () => {
    const { threads } = readComments(FILE);
    expect(threads).toEqual([
      {
        id: "c1",
        resolved: false,
        place: "words",
        words: "one **live** process for each state folder",
        messages: [
          { author: "You", at: "6 Dec 09:14", body: "Does an agent keep the mark?" },
          { author: "Claude", at: "6 Dec 09:20", body: "It does.\n\nA second paragraph." },
        ],
      },
      {
        id: "c2",
        resolved: true,
        place: "words",
        words: "a second mark with a [link](https://example.com)",
        messages: [{ author: "You", at: "5 Dec 17:02", body: "Old." }],
      },
      {
        id: "c3",
        resolved: false,
        place: "block",
        anchor: { path: "src/host/thread-store.ts", line: 45 },
        quote: "await rename(draft, file);",
        messages: [{ author: "You", at: "6 Dec 10:05", body: "Is the rename one step?" }],
      },
    ]);
  });

  it("gives the text to draw: marks as private characters, no threads, the same lines", () => {
    const { body } = readComments(FILE);
    expect(body.split("\n")).toHaveLength(FILE.split("\n").length);
    expect(body).not.toContain("[^c");
    expect(body).not.toContain("Does an agent");
    expect(body.split("\n")[2]).toBe(
      `A host keeps ${MARK.open}c1${MARK.named} one **live** process for each state folder ${MARK.close}, and`,
    );
    expect(body.split("\n")[9]).toBe(`${MARK.point}c3${MARK.named}`);
    expect(body.split("\n")[11]).toBe("The end.");
  });

  it("finds no mark and no thread in code", () => {
    const text = [
      "Write `[words][^c1]` to mark words.",
      "",
      "```md",
      "[more][^c1]",
      "[^c1]: **You** · now",
      "    Not a thread.",
      "```",
      "",
      "[^c1]: **You** · now",
      "    A thread whose words are gone.",
    ].join("\n");
    const { threads, body } = readComments(text);
    expect(threads.map((thread) => [thread.id, thread.place])).toEqual([["c1", "detached"]]);
    expect(body).toContain("`[words][^c1]`");
    expect(body).toContain("Not a thread.");
  });

  it("draws a mark through bold words and a link, and puts a block's comments on the block", () => {
    // The id of the first thread is at two places: both are marks of it.
    const { blocks, threads, headings } = parseMarkdown(
      FILE.replace("# Plan", "# The [Plan][^c1]"),
      { comments: true },
    );
    expect(headings[0]).toMatchObject({ id: "md-the-plan", text: "The Plan" });
    expect(threads.map((thread) => thread.id)).toEqual(["c1", "c2", "c3"]);
    expect(blocks.map((block) => [block.node.tagName, block.comments])).toEqual([
      ["h1", ["c1"]],
      ["p", ["c1", "c2"]],
      ["pre", ["c3"]],
      ["p", []],
    ]);
    const paragraph = elements([blocks[1]!.node]);
    const marks = paragraph.filter((node) => node.tagName === "mark");
    expect(marks.map((mark) => [mark.properties.dataComment, textOf(mark)])).toEqual([
      ["c1", "one "],
      ["c1", "live"],
      ["c1", " process for each state folder"],
      ["c2", "a second mark with a "],
      ["c2", "link"],
    ]);
    // The link keeps its target, and the marked words are inside it.
    const link = paragraph.find((node) => node.tagName === "a")!;
    expect(link.properties.href).toBe("https://example.com");
    expect(textOf(blocks[1]!.node)).not.toMatch(/[\uE000-\uF8FF]/);
    expect(textOf(blocks[1]!.node)).toBe(
      "A host keeps one live process for each state folder, and\na second mark with a link too.",
    );
  });

  it("keeps the Markdown at the edges of the marked words", () => {
    const marked = (text: string) => {
      const { blocks } = parseMarkdown(text, { comments: true, wikiLinks: true });
      const all = elements(blocks.map((block) => block.node));
      return {
        all,
        text: blocks.map((block) => textOf(block.node)).join("\n"),
        marks: all.filter((node) => node.tagName === "mark").map(textOf),
      };
    };
    const thread = "\n\n[^c1]: **You** · now\n    Why?\n";
    const emphasis = marked(`See [_this_ word and **that**][^c1] now.${thread}`);
    expect(emphasis.all.filter((node) => node.tagName === "em").map(textOf)).toEqual(["this"]);
    expect(emphasis.all.filter((node) => node.tagName === "strong").map(textOf)).toEqual(["that"]);
    expect(emphasis.text).toBe("See this word and that now.");
    const address = marked(`See [https://example.com/a][^c1] now.${thread}`);
    expect(address.all.find((node) => node.tagName === "a")?.properties.href).toBe(
      "https://example.com/a",
    );
    expect(address.text).toBe("See https://example.com/a now.");
    // A wiki link in the marked words is a link, and the mark is a mark.
    const wiki = marked(`See [the [[Other Note|note]] here][^c1] now.${thread}`);
    expect(wiki.all.find((node) => node.tagName === "a")?.properties.href).toBe(
      "med-vault:wiki:Other%20Note",
    );
    expect(wiki.marks.join("")).toBe("the note here");
    expect(wiki.text).toBe("See the note here now.");
  });

  it("adds a comment on words: brackets, an id, and a thread at the end", () => {
    const text = "First paragraph.\n\nThe store writes one file.\n";
    const from = text.indexOf("one file");
    const edit = ok(addComment(text, { from, to: from + "one file".length }, you));
    expect(edit.id).toBe("c1");
    expect(edit.markdown).toBe(
      [
        "First paragraph.",
        "",
        "The store writes [one file][^c1].",
        "",
        "[^c1]: **You** · 6 Dec 11:00",
        "    A new question.",
        "",
      ].join("\n"),
    );
    // A second comment, inside the first one's words, takes the next id.
    const inner = edit.markdown.indexOf("file]");
    const second = ok(addComment(edit.markdown, { from: inner, to: inner + 4 }, you));
    expect(second.id).toBe("c2");
    expect(second.markdown).toContain("[one [file][^c2]][^c1]");
    expect(readComments(second.markdown).threads.map((thread) => thread.words)).toEqual([
      "one [file][^c2]",
      "file",
    ]);
  });

  it("refuses words in code, in two paragraphs, or that cut a link", () => {
    const text = "See `code here` and [a link](https://example.com).\n\nNext.\n";
    const at = (words: string) => {
      const from = text.indexOf(words);
      return addComment(text, { from, to: from + words.length }, you);
    };
    expect(at("code")).toMatchObject({ ok: false });
    expect(at("link](https")).toMatchObject({ ok: false });
    expect(at("example.com).\n\nNext")).toMatchObject({ ok: false });
    expect(at("[a link](https://example.com)")).toMatchObject({ ok: true });
    // Inline code whole, among the words, is words. An end inside it is not.
    expect(at("See `code here` and")).toMatchObject({ ok: true });
    expect(at("`code here`")).toMatchObject({ ok: true });
    expect(at("here` and")).toMatchObject({ ok: false });
  });

  it("adds a comment on a block, and a second one shares its line", () => {
    const text = ["Before.", "", "```diff", "src/a.ts", "```", "", "After.", ""].join("\n");
    const first = ok(
      addBlockComment(text, 5, you, {
        anchor: { path: "src/a.ts", line: 12, endLine: 14 },
        quote: "const a = 1;\nconst b = 2;",
      }),
    );
    expect(first.markdown.split("\n").slice(4, 9)).toEqual(["```", "", "[^c1]", "", "After."]);
    const second = ok(addBlockComment(first.markdown, 5, { ...you, body: "And this?" }));
    expect(second.markdown.split("\n")[6]).toBe("[^c1] [^c2]");
    const { threads } = readComments(second.markdown);
    expect(threads[0]).toMatchObject({
      place: "block",
      anchor: { path: "src/a.ts", line: 12, endLine: 14 },
      quote: "const a = 1;\nconst b = 2;",
      messages: [you],
    });
    expect(threads[1]).toMatchObject({ place: "block", messages: [{ body: "And this?" }] });
    expect(parseMarkdown(second.markdown, { comments: true }).blocks[1]).toMatchObject({
      comments: ["c1", "c2"],
    });
  });

  it("replies, resolves, and opens a resolved thread again with a reply", () => {
    const resolved = setResolved(FILE, "c1", true)!;
    expect(readComments(resolved).threads[0]).toMatchObject({ resolved: true });
    expect(resolved).toContain("[^c1]: resolved · **You** · 6 Dec 09:14");
    const replied = addReply(resolved, "c1", {
      author: "You",
      at: "now",
      body: "One more.\n\n**Claude** · never",
    })!;
    const thread = readComments(replied).threads[0]!;
    expect(thread.resolved).toBe(false);
    // A line of a body that reads as a name stays in its body.
    expect(thread.messages.map((message) => message.author)).toEqual(["You", "Claude", "You"]);
    expect(thread.messages[2]!.body).toBe("One more.\n\n**Claude** · never");
    expect(addReply(FILE, "c9", you)).toBeUndefined();
    // The other threads and the text are as they were.
    expect(readComments(replied).threads.slice(1)).toEqual(readComments(FILE).threads.slice(1));
    expect(replied.split("\n").slice(0, 13)).toEqual(FILE.split("\n").slice(0, 13));
  });

  it("keeps a file's line ends", () => {
    const text = "First paragraph.\r\n\r\nThe store writes one file.\r\n";
    const from = text.indexOf("one file");
    const added = ok(addComment(text, { from, to: from + 8 }, you));
    expect(added.markdown).toBe(
      [
        "First paragraph.",
        "",
        "The store writes [one file][^c1].",
        "",
        "[^c1]: **You** · 6 Dec 11:00",
        "    A new question.",
        "",
      ].join("\r\n"),
    );
    expect(readComments(added.markdown).threads[0]).toMatchObject({
      words: "one file",
      messages: [you],
    });
    const replied = addReply(added.markdown, "c1", { ...you, body: "And more." })!;
    expect(replied.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(readComments(replied).threads[0]!.messages).toHaveLength(2);
    expect(removeComment(added.markdown, "c1")).toBe(text);
    const block = ok(addBlockComment("```diff\r\nsrc/a.ts\r\n```\r\n\r\nAfter.\r\n", 3, you));
    expect(block.markdown.split("\r\n").slice(2, 5)).toEqual(["```", "", "[^c1]"]);
  });

  it("keeps a thread that an agent wrote without a name", () => {
    const text = "Some [words][^c1].\n\n[^c1]: Is this right?\n    More of it.\n";
    const { threads } = readComments(text);
    expect(threads[0]!.messages).toEqual([
      { author: "", at: "", body: "Is this right?\nMore of it." },
    ]);
    const resolved = setResolved(text, "c1", true)!;
    expect(readComments(resolved).threads[0]).toMatchObject({
      resolved: true,
      messages: [{ author: "", at: "", body: "Is this right?\nMore of it." }],
    });
    const replied = addReply(text, "c1", you)!;
    expect(readComments(replied).threads[0]!.messages).toEqual([
      { author: "", at: "", body: "Is this right?\nMore of it." },
      you,
    ]);
  });

  it("gives a new comment an id that no mark and no thread has", () => {
    // The thread of c4 is gone, and its mark is not.
    const text = "Some [words][^c4] and more words.\n\n[^c2]: **You** · now\n    Detached.\n";
    const from = text.indexOf("more words");
    expect(ok(addComment(text, { from, to: from + 10 }, you)).id).toBe("c5");
    expect(ok(addBlockComment(text, 1, you)).id).toBe("c5");
  });

  it("reads a line of three backticks that closes on the line as text", () => {
    const text = "```js``` is [marked][^c1] here.\n\n[^c1]: **You** · now\n    Why?\n";
    expect(readComments(text).threads[0]).toMatchObject({ place: "words", words: "marked" });
  });

  it("writes a thread as it read it", () => {
    expect(setResolved(FILE, "c1", false)).toBe(FILE);
    expect(setResolved(FILE, "c3", false)).toBe(FILE);
    expect(setResolved(setResolved(FILE, "c2", false)!, "c2", true)).toBe(FILE);
  });

  it("removes a comment and leaves its words", () => {
    const text = "The store writes one file.\n";
    const from = text.indexOf("one file");
    const added = ok(addComment(text, { from, to: from + 8 }, you));
    expect(removeComment(added.markdown, added.id)).toBe(text);
    const block = ["```diff", "src/a.ts", "```", "", "After.", ""].join("\n");
    const pointed = ok(addBlockComment(block, 3, you));
    expect(removeComment(pointed.markdown, pointed.id)!.trimEnd()).toBe(block.trimEnd());
    const without = removeComment(FILE, "c2")!;
    expect(without).toContain(
      "[a second mark with a [link](https://example.com)] too."
        .replace("[a", "a")
        .replace(")]", ")"),
    );
    expect(readComments(without).threads.map((thread) => thread.id)).toEqual(["c1", "c3"]);
  });
});
