import { describe, expect, it } from "vitest";
import {
  commentTime,
  currentHeading,
  marginsBefore,
  pageOf,
  threadSummary,
} from "@/v2/behaviors/document-page";
import { parseMarkdown, type MarkdownElement, type MarkdownNode } from "@/v2/behaviors/markdown";
import { addReply, setResolved } from "@/v2/behaviors/markdown-comments";
import { SAMPLE_COMMENTED_DOCUMENT } from "@/v2/design/fixtures";

const page = (markdown: string) => pageOf(parseMarkdown(markdown, { comments: true }));
const elements = (nodes: readonly MarkdownNode[]): MarkdownElement[] =>
  nodes.flatMap((node) => (node.type === "element" ? [node, ...elements(node.children)] : []));

describe("a document as a page", () => {
  it("puts each thread beside the block of its words, in the order of the text", () => {
    const { rows, threads, detached } = page(SAMPLE_COMMENTED_DOCUMENT);
    expect(
      rows
        .filter((row) => row.threads.length > 0)
        .map((row) => [row.block.node.tagName, row.threads.map((thread) => thread.id)]),
    ).toEqual([
      ["p", ["c1"]],
      ["p", ["c2"]],
      ["pre", ["c4"]],
      ["ul", ["c3"]],
    ]);
    expect(threads.map((thread) => thread.id)).toEqual(["c1", "c2", "c4", "c3"]);
    expect(detached).toEqual([]);
    // Each margin knows the one above it: its threads go under that one's.
    const withThreads = rows.flatMap((row, at) => (row.threads.length > 0 ? [at] : []));
    const before = marginsBefore(rows);
    expect(withThreads.map((at) => before[at])).toEqual([undefined, ...withThreads.slice(0, -1)]);
    // A comment that the reader starts at the first row is a margin too.
    expect(marginsBefore(rows, 0)[withThreads[0]!]).toBe(0);
    expect(marginsBefore(rows, 0)[0]).toBeUndefined();
  });

  it("spaces a row by what it is and by what is before it", () => {
    const { rows } = page("# Title\n\nLead.\n\n## Part\n\nOne.\n\nTwo.\n\n### Detail\n\n- a\n");
    expect(rows.map((row) => [row.block.node.tagName, row.space])).toEqual([
      ["h1", "first"],
      ["p", "afterTitle"],
      ["h2", "section"],
      ["p", "afterHeading"],
      ["p", "block"],
      ["h3", "subsection"],
      ["ul", "afterHeading"],
    ]);
  });

  it("gives the outline: a title, sections and their parts, and the open comments of each", () => {
    const { title, outline } = page(SAMPLE_COMMENTED_DOCUMENT);
    expect(title?.text).toBe("Comments that live in the file");
    expect(outline.map((item) => [item.heading.text, item.depth, item.comments])).toEqual([
      ["Why", 0, 1],
      ["The mark", 0, 2],
      // Its one thread is resolved.
      ["What a mark cannot do", 1, 0],
      ["Rules for an agent", 0, 0],
      ["What is next", 0, 0],
    ]);
    // Two first-level headings: neither is the title.
    const two = page("# One\n\ntext\n\n# Two\n\n## Part\n");
    expect(two.title).toBeUndefined();
    expect(two.outline.map((item) => [item.heading.text, item.depth])).toEqual([
      ["One", 0],
      ["Two", 0],
      ["Part", 1],
    ]);
  });

  it("lists a thread whose words are gone as detached, after the others", () => {
    const text =
      "Some [words][^c1] here.\n\n[^c1]: **You** · now\n    A.\n\n[^c2]: **You** · now\n    B.\n";
    const { threads, detached } = page(text);
    expect(detached.map((thread) => thread.id)).toEqual(["c2"]);
    expect(threads.map((thread) => thread.id)).toEqual(["c1", "c2"]);
  });

  it("marks the words of a resolved thread, and changes only that block's signature", () => {
    const before = parseMarkdown(SAMPLE_COMMENTED_DOCUMENT, { comments: true });
    const after = parseMarkdown(setResolved(SAMPLE_COMMENTED_DOCUMENT, "c1", true)!, {
      comments: true,
    });
    const marks = (document: typeof before) =>
      elements(document.blocks.map((block) => block.node))
        .filter((node) => node.tagName === "mark")
        .map((node) => [node.properties.dataComment, node.properties.dataResolved === true]);
    expect(marks(before)).toEqual([
      ["c1", false],
      ["c2", false],
      ["c3", true],
    ]);
    expect(marks(after)[0]).toEqual(["c1", true]);
    const changed = after.blocks.filter(
      (block, at) => block.signature !== before.blocks[at]!.signature,
    );
    expect(changed.map((block) => block.comments)).toEqual([["c1"]]);
    // A reply changes no block: the threads are not in the blocks.
    const replied = parseMarkdown(
      addReply(SAMPLE_COMMENTED_DOCUMENT, "c1", { author: "You", at: "now", body: "More." })!,
      { comments: true },
    );
    expect(replied.blocks.map((block) => block.signature)).toEqual(
      before.blocks.map((block) => block.signature),
    );
  });

  it("says where the reader is: the last heading at the line, or the last one at the end", () => {
    expect(currentHeading([-400, -20, 30, 300], false)).toBe(2);
    // A section's heading at the top, and its first part right under it.
    expect(currentHeading([32, 92], false)).toBe(0);
    expect(currentHeading([40, 300], false)).toBe(0);
    expect(currentHeading([200, 300], false)).toBe(0);
    expect(currentHeading([-400, -20, undefined, 300], true)).toBe(3);
    expect(currentHeading([], false)).toBe(0);
  });

  it("writes a time as the file holds it, and a thread in one line", () => {
    expect(commentTime(new Date(2026, 11, 6, 9, 4))).toBe("6 Dec 09:04");
    const { threads } = page(SAMPLE_COMMENTED_DOCUMENT);
    expect(threadSummary(threads[0]!)).toBe(
      "Does an agent keep the mark when it rewrites the whole sentence?",
    );
    expect(threadSummary({ id: "c9", resolved: false, messages: [], place: "detached" })).toBe(
      "Comment",
    );
  });
});
