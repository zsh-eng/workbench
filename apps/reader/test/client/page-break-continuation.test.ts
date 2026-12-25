import { describe, expect, it } from "vite-plus/test";
import {
  findPageBreakContinuation,
  type PageTextBounds,
  type TextBlockRange,
} from "@/features/reader/scroll/page-break-continuation";

/** Paragraphs joined as canonical text keeps them: source whitespace between. */
function chapter(...paragraphs: string[]) {
  let fullText = "";
  const blocks: TextBlockRange[] = [];
  paragraphs.forEach((paragraph, index) => {
    const start = fullText.length;
    fullText += paragraph + "\n  ";
    blocks.push({ blockId: `b${index}`, start, end: fullText.length });
  });
  return { fullText, blocks };
}

const at = (fullText: string, text: string, after = 0) => {
  const index = fullText.indexOf(text, after);
  if (index < 0) throw new Error(`No "${text}"`);
  return index;
};

/** A page that ends just after `endText` and starts at `startText`. */
function page(
  fullText: string,
  startText: string,
  endText: string,
  lineChars = 30,
): PageTextBounds {
  const start = at(fullText, startText);
  const end = at(fullText, endText) + endText.length;
  return {
    start,
    end,
    firstLineEnd: start + lineChars,
    lastLineStart: end - lineChars,
  };
}

describe("findPageBreakContinuation", () => {
  const { fullText, blocks } = chapter(
    "The merchant spoke softly. I was prosperous, but I was also a man who had lost his way, and the gate stood open before me.",
    "A new paragraph begins here. It has two sentences.",
  );

  it("finishes the sentence the page break cuts", () => {
    const bounds = page(fullText, "The merchant", "I was prosperous, but");
    const selection = {
      start: at(fullText, "I was prosperous"),
      end: bounds.end,
    };
    const result = findPageBreakContinuation({
      fullText,
      blocks,
      selection,
      page: bounds,
      edge: "end",
    })!;
    expect(fullText.slice(result.start, result.end)).toBe(
      "I was prosperous, but I was also a man who had lost his way, and the gate stood open before me.",
    );
    expect(result.beyond).toBe(
      "I was also a man who had lost his way, and the gate stood open before me.",
    );
  });

  it("offers the next paragraph from partway along the last line", () => {
    const bounds = page(fullText, "The merchant", "stood open before me.");
    const selection = {
      start: at(fullText, "and the gate"),
      end: at(fullText, "stood"),
    };
    const result = findPageBreakContinuation({
      fullText,
      blocks,
      selection,
      page: bounds,
      edge: "end",
    })!;
    expect(fullText.slice(selection.end, result.end)).toBe(
      "stood open before me.\n  A new paragraph begins here.",
    );
    expect(result.beyond).toBe("A new paragraph begins here.");
    expect(result.end).toBe(
      at(fullText, "begins here.") + "begins here.".length,
    );
  });

  it("offers nothing until at least one character on the last line is selected", () => {
    const bounds = page(fullText, "The merchant", "I was prosperous, but");
    const selection = {
      start: at(fullText, "The merchant"),
      end: bounds.lastLineStart,
    };
    expect(
      findPageBreakContinuation({
        fullText,
        blocks,
        selection,
        page: bounds,
        edge: "end",
      }),
    ).toBeNull();
  });

  it("can continue before the cut sentence starts on the last line", () => {
    // The last line holds "...spoke softly. I was prosperous, but"; the
    // selection ends after "softly." and the cut sentence comes later.
    const bounds = page(fullText, "The merchant", "I was prosperous, but", 36);
    const selection = {
      start: at(fullText, "The merchant"),
      end: at(fullText, "softly.") + "softly.".length,
    };
    const result = findPageBreakContinuation({
      fullText,
      blocks,
      selection,
      page: bounds,
      edge: "end",
    })!;
    expect(fullText.slice(selection.end, result.end)).toBe(
      " I was prosperous, but I was also a man who had lost his way, and the gate stood open before me.",
    );
    expect(result.beyond).toMatch(/^I was also/);
  });

  it("reaches back to where the sentence starts on the previous page", () => {
    const pageStart = at(fullText, "I was also a man");
    const bounds: PageTextBounds = {
      start: pageStart,
      end: fullText.length,
      firstLineEnd: pageStart + 30,
      lastLineStart: fullText.length - 30,
    };
    const selection = {
      start: pageStart,
      end: at(fullText, "his way") + "his way".length,
    };
    const result = findPageBreakContinuation({
      fullText,
      blocks,
      selection,
      page: bounds,
      edge: "start",
    })!;
    expect(fullText.slice(result.start, result.end)).toBe(
      "I was prosperous, but I was also a man who had lost his way",
    );
    expect(result.beyond).toBe("I was prosperous, but");
  });

  it("can reach back from partway through a new sentence on the first line", () => {
    const bounds = page(fullText, "I was prosperous", "and the gate");
    const before = (start: number) =>
      findPageBreakContinuation({
        fullText,
        blocks,
        selection: { start, end: bounds.end },
        page: bounds,
        edge: "start",
      });
    expect(before(at(fullText, "prosperous"))?.beyond).toBe(
      "The merchant spoke softly.",
    );
    expect(before(bounds.firstLineEnd)).toBeNull();
  });

  it("reads source line wraps inside a paragraph as spaces", () => {
    const wrapped = chapter(
      "She had never\n    before seen a rabbit with\n    a watch. Then she ran.",
    );
    const bounds = page(wrapped.fullText, "She had", "She had never");
    const result = findPageBreakContinuation({
      fullText: wrapped.fullText,
      blocks: wrapped.blocks,
      selection: { start: at(wrapped.fullText, "had"), end: bounds.end },
      page: bounds,
      edge: "end",
    })!;
    expect(result.beyond).toBe("before seen a rabbit with a watch.");
  });

  it("offers nothing at the end of the chapter", () => {
    const bounds = page(fullText, "The merchant", "It has two sentences.");
    const selection = { start: at(fullText, "It has"), end: bounds.end };
    expect(
      findPageBreakContinuation({
        fullText,
        blocks,
        selection,
        page: bounds,
        edge: "end",
      }),
    ).toBeNull();
  });
});
