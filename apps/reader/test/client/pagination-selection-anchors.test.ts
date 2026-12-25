import { PageSliceView } from "@/features/reader/PageSliceView";
import { captureSelection } from "@/features/reader/scroll/selection-transfer";
import {
  layoutTextLines,
  prepareBlocks,
  type Block,
  type PaginationConfig,
  type PreparedBlock,
  type ResolvedSpread,
  type TextSlice,
} from "@/lib/pagination-v2";
import { resolveDomEndpointToContentAnchor } from "@/lib/pagination-v2/engine/selection-anchors";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vite-plus/test";

const BASE_PAGINATION_CONFIG: PaginationConfig = {
  fontConfig: {
    bodyFamily: '"Inter", sans-serif',
    headingFamily: '"Inter", sans-serif',
    codeFamily: '"Courier New", monospace',
    baseSizePx: 16,
  },
  layoutTheme: {
    baseFontSizePx: 16,
    lineHeightFactor: 1.5,
    paragraphSpacingFactor: 1.2,
    headingSpaceAbove: 1.5,
    headingSpaceBelow: 0.7,
    textAlign: "left",
  },
  viewport: { width: 620, height: 860 },
};

function renderSlice(slice: TextSlice): HTMLElement {
  document.body.innerHTML = renderToStaticMarkup(
    createElement(PageSliceView, {
      slice,
      sliceIndex: 0,
      bookId: "book-1",
      deferredImageCache: new Map(),
      baseFontSize: BASE_PAGINATION_CONFIG.fontConfig.baseSizePx,
    }),
  );

  const paragraph = document.body.querySelector("p");
  if (!(paragraph instanceof HTMLElement)) {
    throw new Error("Expected rendered paragraph element");
  }
  return paragraph;
}

function createSpread(slice: TextSlice, chapterIndex: number): ResolvedSpread {
  return {
    slots: [
      {
        kind: "page",
        slotIndex: 0,
        page: {
          currentPage: 1,
          totalPages: 1,
          currentPageInChapter: 1,
          totalPagesInChapter: 1,
          chapterIndex,
          content: [slice],
        },
      },
    ],
    intent: { kind: "replace" },
    currentPage: 1,
    totalPages: 1,
    currentSpread: 1,
    totalSpreads: 1,
    chapterIndexStart: chapterIndex,
    chapterIndexEnd: chapterIndex,
  };
}

function buildPreparedChapter(blocks: Block[]): PreparedBlock[] {
  return prepareBlocks(blocks, BASE_PAGINATION_CONFIG.fontConfig);
}

function buildSingleSlice(
  blocks: Block[],
  width = 1000,
): {
  slice: TextSlice;
  preparedByChapter: PreparedBlock[][];
} {
  const prepared = buildPreparedChapter(blocks);
  const textBlock = prepared[0];
  expect(textBlock?.type).toBe("text");
  if (!textBlock || textBlock.type !== "text") {
    throw new Error("Expected first prepared block to be text");
  }

  const { lines } = layoutTextLines(textBlock.items, width);
  return {
    slice: {
      type: "text",
      blockId: textBlock.id,
      tag: textBlock.tag,
      lineHeight: 24,
      textAlign: "left",
      renderMode: "native",
      lines,
    },
    preparedByChapter: [prepared],
  };
}

describe("resolveDomEndpointToContentAnchor", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("resolves a text-node endpoint inside a multi-segment fragment", () => {
    const blocks: Block[] = [
      {
        type: "text",
        id: "intro",
        tag: "p",
        runs: [
          {
            kind: "text",
            text: "alpha beta gamma",
            bold: false,
            italic: false,
            isCode: false,
          },
        ],
      },
    ];

    const { slice, preparedByChapter } = buildSingleSlice(blocks);
    const paragraph = renderSlice(slice);
    const textNode = Array.from(paragraph.querySelectorAll("span"))
      .map((span) => span.firstChild)
      .find((node) => node?.nodeType === Node.TEXT_NODE);
    expect(textNode?.nodeType).toBe(Node.TEXT_NODE);
    if (!textNode) return;

    const anchor = resolveDomEndpointToContentAnchor({
      node: textNode,
      offset: "alpha ".length,
      spread: createSpread(slice, 0),
      preparedByChapter,
    });

    expect(anchor).toEqual({
      type: "text",
      chapterIndex: 0,
      blockId: "intro",
      offset: {
        itemIndex: 0,
        segmentIndex: 2,
        graphemeIndex: 0,
      },
    });
  });

  it("resolves endpoints from nested highlight markup back to the fragment anchor", () => {
    const slice: TextSlice = {
      type: "text",
      blockId: "highlighted-block",
      tag: "p",
      lineHeight: 24,
      textAlign: "left",
      renderMode: "native",
      lines: [
        {
          fragments: [
            {
              kind: "text",
              text: "world",
              font: '400 16px "Inter", sans-serif',
              leadingGap: 0,
              isCode: false,
              highlightMarks: [{ id: "h1", color: "yellow" }],
              anchorStart: {
                itemIndex: 0,
                segmentIndex: 0,
                graphemeIndex: 0,
              },
              anchorEnd: {
                itemIndex: 0,
                segmentIndex: 1,
                graphemeIndex: 0,
              },
            },
          ],
          isLastInBlock: true,
        },
      ],
    };
    const preparedByChapter = [
      buildPreparedChapter([
        {
          type: "text",
          id: "highlighted-block",
          tag: "p",
          runs: [
            {
              kind: "text",
              text: "world",
              bold: false,
              italic: false,
              isCode: false,
            },
          ],
        },
      ]),
    ];

    const paragraph = renderSlice(slice);
    const textNode = paragraph.querySelector("mark")?.firstChild;
    expect(textNode?.nodeType).toBe(Node.TEXT_NODE);
    if (!textNode) return;

    const anchor = resolveDomEndpointToContentAnchor({
      node: textNode,
      offset: 3,
      spread: createSpread(slice, 0),
      preparedByChapter,
    });

    expect(anchor).toEqual({
      type: "text",
      chapterIndex: 0,
      blockId: "highlighted-block",
      offset: {
        itemIndex: 0,
        segmentIndex: 0,
        graphemeIndex: 3,
      },
    });
  });

  it("resolves element-boundary endpoints to the shared fragment boundary", () => {
    const blocks: Block[] = [
      {
        type: "text",
        id: "boundary-block",
        tag: "p",
        runs: [
          {
            kind: "text",
            text: "alpha beta gamma delta epsilon zeta",
            bold: false,
            italic: false,
            isCode: false,
          },
        ],
      },
    ];

    const { slice, preparedByChapter } = buildSingleSlice(blocks, 120);
    const paragraph = renderSlice(slice);
    expect(paragraph.childNodes.length).toBeGreaterThan(1);

    const anchor = resolveDomEndpointToContentAnchor({
      node: paragraph,
      offset: 1,
      spread: createSpread(slice, 0),
      preparedByChapter,
    });

    const firstFragment = slice.lines[0]?.fragments[0];
    expect(firstFragment?.anchorEnd).toBeDefined();
    expect(anchor).toEqual({
      type: "text",
      chapterIndex: 0,
      blockId: "boundary-block",
      offset: firstFragment?.anchorEnd,
    });
  });

  it("resolves an end boundary before an empty wrapper to the previous fragment", () => {
    const blocks: Block[] = [
      {
        type: "text",
        id: "paragraph-block",
        tag: "p",
        runs: [
          {
            kind: "text",
            text: "The young man noticed her. His face was narrow, his blue eyes keen.",
            bold: false,
            italic: false,
            isCode: false,
          },
        ],
      },
    ];

    const { slice, preparedByChapter } = buildSingleSlice(blocks, 220);
    const preparedByVisibleChapter: PreparedBlock[][] = [];
    preparedByVisibleChapter[23] = preparedByChapter[0] ?? [];
    const paragraph = renderSlice(slice);
    const emptyWrapper = document.createElement("div");
    paragraph.after(emptyWrapper);

    const anchor = resolveDomEndpointToContentAnchor({
      node: emptyWrapper,
      offset: 0,
      spread: createSpread(slice, 23),
      preparedByChapter: preparedByVisibleChapter,
      fallbackBias: "backward",
    });

    const lastLine = slice.lines[slice.lines.length - 1];
    const lastFragment = lastLine?.fragments[lastLine.fragments.length - 1];
    expect(lastFragment?.anchorEnd).toBeDefined();
    expect(anchor).toEqual({
      type: "text",
      chapterIndex: 23,
      blockId: "paragraph-block",
      offset: lastFragment?.anchorEnd,
    });
  });

  it("resolves text-node endpoints inside an unanchored leading-gap span between inline runs", () => {
    const blocks: Block[] = [
      {
        type: "text",
        id: "italic-transition",
        tag: "p",
        runs: [
          {
            kind: "text",
            text: "aired that thought. ",
            bold: false,
            italic: false,
            isCode: false,
          },
          {
            kind: "text",
            text: "After this day, who knows what we may accomplish together?",
            bold: false,
            italic: true,
            isCode: false,
          },
        ],
      },
    ];

    const { slice, preparedByChapter } = buildSingleSlice(blocks, 1000);
    const paragraph = renderSlice(slice);
    const spread = createSpread(slice, 0);

    // PageSliceView renders the space between normal and italic runs as an
    // unanchored gap <span> </span>.
    const gapSpan = Array.from(paragraph.querySelectorAll("span")).find(
      (span) =>
        span.textContent === " " &&
        !span.hasAttribute("data-content-anchor-start") &&
        !span.hasAttribute("data-reader-line"),
    );
    const gapTextNode = gapSpan?.firstChild;
    expect(gapTextNode?.nodeType).toBe(Node.TEXT_NODE);
    if (!gapTextNode) return;

    const firstFragment = slice.lines[0]?.fragments[0];
    const italicFragment = slice.lines[0]?.fragments[1];
    expect(firstFragment?.anchorEnd).toBeDefined();
    expect(italicFragment?.anchorStart).toBeDefined();

    // Start handle landing in the gap space before the italic run resolves
    // forward to the start of the italic fragment.
    const startAnchor = resolveDomEndpointToContentAnchor({
      node: gapTextNode,
      offset: 0,
      spread,
      preparedByChapter,
      fallbackBias: "forward",
    });
    expect(startAnchor).toEqual({
      type: "text",
      chapterIndex: 0,
      blockId: "italic-transition",
      offset: italicFragment?.anchorStart,
    });

    // End handle landing in the gap space after the normal run resolves
    // backward to the end of the preceding fragment.
    const endAnchor = resolveDomEndpointToContentAnchor({
      node: gapTextNode,
      offset: 1,
      spread,
      preparedByChapter,
      fallbackBias: "backward",
    });
    expect(endAnchor).toEqual({
      type: "text",
      chapterIndex: 0,
      blockId: "italic-transition",
      offset: firstFragment?.anchorEnd,
    });

    // Cross-page selection transfer captures gap-span endpoints cleanly too.
    const italicSpan = Array.from(paragraph.querySelectorAll("span")).find(
      (span) => span.textContent?.startsWith("After this day"),
    );
    const italicTextNode = italicSpan?.firstChild;
    expect(italicTextNode?.nodeType).toBe(Node.TEXT_NODE);
    if (!italicTextNode) return;

    const selection = window.getSelection();
    const range = document.createRange();
    range.setStart(gapTextNode, 0);
    range.setEnd(italicTextNode, italicTextNode.textContent?.length ?? 0);
    selection?.removeAllRanges();
    selection?.addRange(range);

    const captured = captureSelection(paragraph, selection);
    expect(captured).not.toBeNull();
    expect(captured?.anchor.blockId).toBe("italic-transition");
    expect(captured?.anchor.fragmentStart).toBe(
      italicSpan?.getAttribute("data-content-anchor-start"),
    );
    expect(captured?.anchor.textOffset).toBe(0);
    expect(captured?.focus.blockId).toBe("italic-transition");
    expect(captured?.focus.textOffset).toBe(
      italicTextNode.textContent?.length ?? 0,
    );

    // Backwards selection whose focus lands in the gap space before the italic run.
    selection?.setBaseAndExtent(
      italicTextNode,
      italicTextNode.textContent?.length ?? 0,
      gapTextNode,
      0,
    );
    const backwards = captureSelection(paragraph, selection);
    expect(backwards).not.toBeNull();
    expect(backwards?.focus.fragmentStart).toBe(
      italicSpan?.getAttribute("data-content-anchor-start"),
    );
    expect(backwards?.focus.textOffset).toBe(0);
    selection?.removeAllRanges();
  });

  it("does not snap unanchored text nodes outside any anchored block to neighboring fragments", () => {
    const blocks: Block[] = [
      {
        type: "text",
        id: "body-block",
        tag: "p",
        runs: [
          {
            kind: "text",
            text: "Body text inside an anchored block.",
            bold: false,
            italic: false,
            isCode: false,
          },
        ],
      },
    ];

    const { slice, preparedByChapter } = buildSingleSlice(blocks, 1000);
    const paragraph = renderSlice(slice);
    const spread = createSpread(slice, 0);

    // Simulates an unanchored repeated table header or stray chrome text next
    // to an anchored block.
    const repeatedHeader = document.createElement("div");
    repeatedHeader.textContent = "Repeated Header";
    paragraph.before(repeatedHeader);
    const headerText = repeatedHeader.firstChild;
    expect(headerText?.nodeType).toBe(Node.TEXT_NODE);
    if (!headerText) return;

    expect(
      resolveDomEndpointToContentAnchor({
        node: headerText,
        offset: 0,
        spread,
        preparedByChapter,
        fallbackBias: "forward",
      }),
    ).toBeNull();
    expect(
      resolveDomEndpointToContentAnchor({
        node: headerText,
        offset: headerText.textContent?.length ?? 0,
        spread,
        preparedByChapter,
        fallbackBias: "backward",
      }),
    ).toBeNull();
  });
});
