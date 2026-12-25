import { describe, expect, it } from "vite-plus/test";
import {
  blockCommentEdit,
  replyEdit,
  resolveEdit,
  sameLines,
  wordsCommentEdit,
} from "@/v2/behaviors/document-edit";
import { addBlockComment, addReply, readComments } from "@/v2/behaviors/markdown-comments";

const FILE = [
  "# A change",
  "",
  "The store writes each file in one step.",
  "",
  "```diff",
  "src/store.ts",
  "```",
  "",
  "The last words.",
  "",
].join("\n");

describe("an edit that is made again on a newer text", () => {
  it("finds a block's lines where they are now", () => {
    const newer = FILE.replace("# A change\n", "# A change\n\nA new first paragraph.\n");
    expect(sameLines(FILE, 5, 7, newer)).toEqual({ start: 7, end: 9 });
    expect(sameLines(FILE, 5, 7, FILE)).toEqual({ start: 5, end: 7 });
    expect(sameLines(FILE, 3, 3, FILE.replace(/\n/g, "\r\n"))).toEqual({ start: 3, end: 3 });
  });

  it("finds no place for a block that changed, that is there twice, or that the text has not", () => {
    expect(sameLines(FILE, 5, 7, FILE.replace("src/store.ts", "src/other.ts"))).toBeUndefined();
    expect(sameLines(FILE, 5, 7, `${FILE}\n\`\`\`diff\nsrc/store.ts\n\`\`\`\n`)).toBeUndefined();
    expect(sameLines(FILE, 9, 12, FILE)).toBeUndefined();
    expect(sameLines(FILE, 0, 0, FILE)).toBeUndefined();
  });

  it("puts a line comment on its block after another writer's thread, with its own id", () => {
    const mine = { author: "You", at: "7 Dec 09:00", body: "Is the rename one step?" };
    const code = { anchor: { path: "src/store.ts", line: 4 } };
    const edit = blockCommentEdit(FILE, { start: 5, end: 7 }, mine, code);
    // On the text that it was made on, it is the comment as the page made it.
    expect(readComments(edit(FILE)!).threads.map((thread) => thread.id)).toEqual(["c1"]);
    // The agent wrote a thread on the same block first, and a line above it.
    const theirs = addBlockComment(
      FILE.replace("# A change\n", "# A change\n\nRead `store.ts` first.\n"),
      9,
      { author: "Claude", at: "7 Dec 08:59", body: "The lock is new." },
      { anchor: { path: "src/store.ts", line: 9 } },
    );
    if (!theirs.ok) throw new Error(theirs.reason);
    const again = edit(theirs.markdown)!;
    const threads = readComments(again).threads;
    expect(threads.map((thread) => [thread.id, thread.messages[0]!.author])).toEqual([
      ["c1", "Claude"],
      ["c2", "You"],
    ]);
    expect(threads[1]!.anchor).toEqual({ path: "src/store.ts", line: 4 });
    expect(again).toContain("Read `store.ts` first.");
    // A block that the other writer changed takes no comment.
    expect(edit(FILE.replace("src/store.ts", "src/other.ts"))).toBeUndefined();
  });

  it("puts a comment on selected words where their paragraph is now", () => {
    const words = { start: 3, end: 3, words: "one step", earlier: 0 };
    const mine = { author: "You", at: "7 Dec 09:00", body: "Also on another volume?" };
    const edit = wordsCommentEdit(FILE, words, mine, {});
    expect(edit(FILE)).toContain("in [one step][^c1].");
    const newer = FILE.replace("# A change\n", "# A change\n\nA new first paragraph.\n");
    const again = edit(newer)!;
    expect(again).toContain("A new first paragraph.");
    expect(again).toContain("in [one step][^c1].");
    // The paragraph changed: the words are not the same place.
    expect(edit(FILE.replace("each file", "every file"))).toBeUndefined();
  });

  it("makes a reply and a new state again only in the thread that the page showed", () => {
    const made = addBlockComment(FILE, 7, { author: "You", at: "7 Dec 08:00", body: "Why?" });
    if (!made.ok) throw new Error(made.reason);
    const thread = readComments(made.markdown).threads[0]!;
    const reply = replyEdit(thread, { author: "You", at: "7 Dec 09:02", body: "And the test?" });
    const newer = addReply(made.markdown, thread.id, {
      author: "Claude",
      at: "7 Dec 09:01",
      body: "For the crash case.",
    })!;
    expect(readComments(reply(newer)!).threads[0]!.messages.map((message) => message.body)).toEqual(
      ["Why?", "For the crash case.", "And the test?"],
    );
    expect(readComments(resolveEdit(thread, true)(newer)!).threads[0]!.resolved).toBe(true);
    // The thread is gone from the text.
    expect(reply(FILE)).toBeUndefined();
    // A new version of the file has another thread at the same id.
    const other = addBlockComment(FILE, 7, {
      author: "Claude",
      at: "7 Dec 10:00",
      body: "A risk.",
    });
    if (!other.ok) throw new Error(other.reason);
    expect(other.id).toBe(thread.id);
    expect(reply(other.markdown)).toBeUndefined();
    expect(resolveEdit(thread, true)(other.markdown)).toBeUndefined();
  });
});
