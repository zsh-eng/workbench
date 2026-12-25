import {
  parseChapterHtml,
  parseChapterHtmlWithCanonicalText,
} from "@/lib/pagination-v2";
import { describe, expect, it } from "vite-plus/test";

describe("parseChapterHtml highlight extraction", () => {
  it("keeps loose marked text in its original block with the same offsets", () => {
    const chapter = (text: string) =>
      parseChapterHtmlWithCanonicalText(
        `<p>First</p><div id="next"><span>${text}</span></div><p>Last</p>`,
      );
    const before = chapter("Keep these words together.");
    const marked = chapter(
      'Keep <mark data-highlight-id="h1">these <mark data-highlight-id="h2">words</mark></mark> together.',
    );
    expect(marked.canonicalText).toEqual(before.canonicalText);
    expect(marked.blocks).toHaveLength(3);
    expect(marked.blocks[1]).toMatchObject({
      targetIds: ["next"],
      runs: [
        { text: "Keep " },
        { text: "these ", highlightMarks: [{ id: "h1" }] },
        { text: "words", highlightMarks: [{ id: "h1" }, { id: "h2" }] },
        { text: " together." },
      ],
    });
  });

  it("preserves blockquote block tags", () => {
    const blocks = parseChapterHtml(
      "<blockquote>Quoted text for styling parity.</blockquote>",
    );

    expect(blocks).toHaveLength(1);

    const block = blocks[0];
    expect(block?.type).toBe("text");
    if (!block || block.type !== "text") return;

    expect(block.tag).toBe("blockquote");
    expect(block.runs[0]).toMatchObject({
      text: "Quoted text for styling parity.",
    });
  });

  it("captures highlight mark metadata on inline runs", () => {
    const html =
      '<p>Hello <mark data-highlight-id="h1" data-color="yellow" data-highlight-start="true" data-highlight-end="true">world</mark>!</p>';

    const blocks = parseChapterHtml(html);
    expect(blocks).toHaveLength(1);

    const block = blocks[0];
    expect(block?.type).toBe("text");
    if (!block || block.type !== "text") return;

    expect(block.runs).toHaveLength(3);
    expect(block.runs[0]).toMatchObject({ text: "Hello " });
    expect(block.runs[1]).toMatchObject({
      text: "world",
      highlightMarks: [
        { id: "h1", color: "yellow", isStart: true, isEnd: true },
      ],
    });
    expect(block.runs[2]).toMatchObject({ text: "!" });
  });

  it("keeps nested marks as stacked highlight metadata", () => {
    const html =
      '<p><mark data-highlight-id="h1" data-color="yellow">ab<mark data-highlight-id="h2" data-color="blue">cd</mark>ef</mark></p>';

    const blocks = parseChapterHtml(html);
    expect(blocks).toHaveLength(1);

    const block = blocks[0];
    expect(block?.type).toBe("text");
    if (!block || block.type !== "text") return;

    expect(block.runs).toHaveLength(3);
    expect(block.runs[0]).toMatchObject({
      text: "ab",
      highlightMarks: [{ id: "h1", color: "yellow" }],
    });
    expect(block.runs[1]).toMatchObject({
      text: "cd",
      highlightMarks: [
        { id: "h1", color: "yellow" },
        { id: "h2", color: "blue" },
      ],
    });
    expect(block.runs[2]).toMatchObject({
      text: "ef",
      highlightMarks: [{ id: "h1", color: "yellow" }],
    });
  });

  it("deduplicates repeated nested wrappers with the same highlight id", () => {
    const html =
      '<p><mark data-highlight-id="h1"><span><mark data-highlight-id="h1">x</mark></span></mark></p>';

    const blocks = parseChapterHtml(html);
    expect(blocks).toHaveLength(1);

    const block = blocks[0];
    expect(block?.type).toBe("text");
    if (!block || block.type !== "text") return;

    expect(block.runs).toHaveLength(1);
    expect(block.runs[0]).toMatchObject({
      text: "x",
      highlightMarks: [{ id: "h1" }],
    });
  });
});
