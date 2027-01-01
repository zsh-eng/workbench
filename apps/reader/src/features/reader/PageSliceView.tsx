import type { PageFragment, PageSlice, TableSlice, TextSlice } from "@/lib/pagination-v2";
import {
  CONTENT_ANCHOR_BLOCK_ID_ATTR,
  CONTENT_ANCHOR_END_ATTR,
  CONTENT_ANCHOR_START_ATTR,
  serializeTextCursorOffset,
} from "@/lib/pagination-v2/content-anchor-dom";
import {
  getInlineRaisePx,
  getNoteRefMetrics,
} from "@/lib/pagination-v2/shared/inline-presentation";
import { measureTextWidth } from "@/lib/pagination-v2/shared/measure";
import { cn } from "@/lib/utils";
import {
  EPUB_HIGHLIGHT_END_ATTRIBUTE,
  EPUB_HIGHLIGHT_START_ATTRIBUTE,
  toCssTextAlign,
} from "@/types/reader.types";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { Fragment, memo } from "react";
import { LazyImage } from "./shared/LazyImage";

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const FONT_SHORTHAND_RE =
  /^(?:(italic|normal|oblique(?:\s+[-\d.]+deg)?)\s+)?(\d{3}|normal|bold|bolder|lighter)\s+(\d+(?:\.\d+)?)px\s+(.+)$/;

interface PageSliceViewProps {
  slice: PageSlice;
  sliceIndex: number;
  baseFontSize: number;
}

function NoteRefBadge({ children }: { children: ReactNode }) {
  return <span className="reader-note-ref-badge">{children}</span>;
}

function isClusteredLinkFragment(fragment: PageFragment): boolean {
  return Boolean(fragment.link) && fragment.inlineRole !== "note-ref";
}

/** Highlight ids whose start or end cap a fragment leaves off. */
interface FlushHighlightEdges {
  start: Set<string>;
  end: Set<string>;
}

const NO_FLUSH_EDGES: FlushHighlightEdges = {
  start: new Set(),
  end: new Set(),
};

/**
 * Finds highlights that end where another begins with no space between, as
 * when two highlights split a word. Neither side gets a rounded cap there, so
 * the colours meet flush.
 */
function getFlushHighlightEdges(fragments: PageFragment[]): FlushHighlightEdges[] | null {
  if (fragments.length <= 1) return null;
  let edges: FlushHighlightEdges[] | null = null;
  for (let index = 0; index < fragments.length - 1; index++) {
    const next = fragments[index + 1]!;
    if (next.leadingGap > 0) continue;
    const currentMarks = fragments[index]!.highlightMarks;
    const nextMarks = next.highlightMarks;
    if (!currentMarks?.length || !nextMarks?.length) continue;
    const ending = currentMarks.filter((m) => m.isEnd);
    const starting = nextMarks.filter((m) => m.isStart);
    if (!ending.length || !starting.length) continue;
    edges ??= fragments.map(() => NO_FLUSH_EDGES);
    edges[index] = {
      start: edges[index]!.start,
      end: new Set(ending.map((mark) => mark.id)),
    };
    edges[index + 1] = {
      start: new Set(starting.map((mark) => mark.id)),
      end: NO_FLUSH_EDGES.end,
    };
  }
  return edges;
}

function renderFragmentSequence(
  fragments: PageFragment[],
  keyPrefix: string,
  getStyle: (fragment: PageFragment, fragmentIndex: number) => CSSProperties,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const flushEdges = getFlushHighlightEdges(fragments);

  for (let index = 0; index < fragments.length;) {
    const fragment = fragments[index];
    if (!fragment) break;

    if (!isClusteredLinkFragment(fragment)) {
      const style = getStyle(fragment, index);
      if (fragment.leadingGap > 0) {
        nodes.push(
          renderLeadingGap(fragment, fragments[index - 1], `${keyPrefix}-gap-${index}`, style),
        );
      }
      nodes.push(
        renderInlineFragment(
          fragment,
          `${keyPrefix}-frag-${index}`,
          style,
          flushEdges ? flushEdges[index] : NO_FLUSH_EDGES,
        ),
      );
      index += 1;
      continue;
    }

    const href = fragment.link?.href;
    const group: PageFragment[] = [fragment];
    let groupEnd = index + 1;

    while (groupEnd < fragments.length) {
      const nextFragment = fragments[groupEnd];
      if (
        !nextFragment ||
        !isClusteredLinkFragment(nextFragment) ||
        nextFragment.link?.href !== href
      ) {
        break;
      }

      group.push(nextFragment);
      groupEnd += 1;
    }

    if (group.length === 1) {
      const style = getStyle(fragment, index);
      if (fragment.leadingGap > 0) {
        nodes.push(
          renderLeadingGap(fragment, fragments[index - 1], `${keyPrefix}-gap-${index}`, style),
        );
      }
      nodes.push(
        renderInlineFragment(
          fragment,
          `${keyPrefix}-frag-${index}`,
          style,
          flushEdges ? flushEdges[index] : NO_FLUSH_EDGES,
        ),
      );
      index = groupEnd;
      continue;
    }

    nodes.push(
      <span key={`${keyPrefix}-cluster-${index}`} className="reader-inline-link-cluster">
        {group.flatMap((groupFragment, groupOffset) => {
          const fragIndex = index + groupOffset;
          const style = getStyle(groupFragment, fragIndex);
          return [
            groupFragment.leadingGap > 0
              ? renderLeadingGap(
                  groupFragment,
                  fragments[fragIndex - 1],
                  `${keyPrefix}-gap-${fragIndex}`,
                  style,
                )
              : null,
            renderInlineFragment(
              groupFragment,
              `${keyPrefix}-frag-${fragIndex}`,
              style,
              flushEdges ? flushEdges[fragIndex] : NO_FLUSH_EDGES,
            ),
          ];
        })}
      </span>,
    );
    index = groupEnd;
  }

  return nodes;
}

function wrapInHighlightMarks(
  text: string,
  marks: PageFragment["highlightMarks"],
  flushEdges: FlushHighlightEdges = NO_FLUSH_EDGES,
): ReactNode {
  if (!marks || marks.length === 0) return text;

  return marks.reduceRight<ReactNode>(
    (content: ReactNode, mark: NonNullable<PageFragment["highlightMarks"]>[number]) => {
      return (
        <mark
          className="epub-highlight"
          data-highlight-id={mark.id}
          data-color={mark.color}
          {...(mark.isStart && !flushEdges.start.has(mark.id)
            ? { [EPUB_HIGHLIGHT_START_ATTRIBUTE]: "true" }
            : {})}
          {...(mark.isEnd && !flushEdges.end.has(mark.id)
            ? { [EPUB_HIGHLIGHT_END_ATTRIBUTE]: "true" }
            : {})}
        >
          {content}
        </mark>
      );
    },
    text,
  );
}

/**
 * Returns the highlights that continue across the space before `fragment`.
 *
 * Text with different formatting renders as separate fragments, and the space
 * between them renders as its own gap span. A highlight that covers both sides
 * must also cover the gap, or the background breaks at each formatting change.
 * Gap marks never carry start or end flags, so they get no end padding.
 */
function getGapHighlightMarks(
  fragment: PageFragment,
  previousFragment: PageFragment | undefined,
): NonNullable<PageFragment["highlightMarks"]> {
  if (!fragment.highlightMarks || !previousFragment?.highlightMarks) return [];

  const previousIds = new Set(previousFragment.highlightMarks.map((mark) => mark.id));
  return fragment.highlightMarks
    .filter((mark) => previousIds.has(mark.id))
    .map((mark) => ({
      id: mark.id,
      ...(mark.color ? { color: mark.color } : {}),
    }));
}

function getFragmentAnchorData(fragment: PageFragment) {
  return {
    ...(fragment.anchorStart
      ? {
          [CONTENT_ANCHOR_START_ATTR]: serializeTextCursorOffset(fragment.anchorStart),
        }
      : {}),
    ...(fragment.anchorEnd
      ? {
          [CONTENT_ANCHOR_END_ATTR]: serializeTextCursorOffset(fragment.anchorEnd),
        }
      : {}),
  };
}

const FRAGMENT_STYLE_CACHE_MAX = 512;
const fragmentTypographyStyleCache = new Map<string, CSSProperties>();
const sliceBaseTypographyStyleCache = new Map<string, CSSProperties>();

function getFragmentTypographyStyle(font: string): CSSProperties {
  const cached = fragmentTypographyStyleCache.get(font);
  if (cached) return cached;

  const match = FONT_SHORTHAND_RE.exec(font.trim());
  let resolved: CSSProperties;
  let baseResolved: CSSProperties;
  if (!match) {
    resolved = {
      font,
      lineHeight: "inherit",
    };
    baseResolved = { font };
  } else {
    const [, fontStyle, fontWeight, fontSizePx, fontFamily] = match;
    // Avoid rendering the CSS font shorthand because it resets line-height before
    // lineHeight is re-applied, which makes inline line metrics harder to reason
    // about across browsers.
    baseResolved = {
      fontFamily,
      fontSize: `${fontSizePx}px`,
      fontStyle: fontStyle ?? "normal",
      fontWeight,
    };
    resolved = {
      ...baseResolved,
      lineHeight: "inherit",
    };
  }

  if (fragmentTypographyStyleCache.size >= FRAGMENT_STYLE_CACHE_MAX) {
    fragmentTypographyStyleCache.clear();
    sliceBaseTypographyStyleCache.clear();
  }
  fragmentTypographyStyleCache.set(font, resolved);
  sliceBaseTypographyStyleCache.set(font, baseResolved);
  return resolved;
}

function getSliceBaseTypographyStyle(
  slice: Extract<PageSlice, { type: "text" }>,
  baseFontSize: number,
): CSSProperties {
  for (let i = 0; i < slice.lines.length; i++) {
    const fragments = slice.lines[i]!.fragments;
    for (let j = 0; j < fragments.length; j++) {
      const fragment = fragments[j]!;
      if (fragment.kind === "text" && fragment.text.length > 0) {
        getFragmentTypographyStyle(fragment.font);
        return sliceBaseTypographyStyleCache.get(fragment.font)!;
      }
    }
  }

  return {
    fontSize: Math.round(baseFontSize),
  };
}

function getInlineFragmentClassName(fragment: PageFragment): string | undefined {
  const isLink = Boolean(fragment.link) && fragment.inlineRole !== "note-ref";
  const isCode = fragment.isCode;
  const isSup = fragment.inlineRole === "superscript";
  const isNoteRef = fragment.inlineRole === "note-ref";
  if (!isLink && !isCode && !isSup && !isNoteRef) return undefined;

  let className = "";
  if (isLink) className = "reader-inline-link";
  if (isCode) className = className ? `${className} reader-inline-code` : "reader-inline-code";
  if (isSup)
    className = className ? `${className} reader-inline-superscript` : "reader-inline-superscript";
  if (isNoteRef) className = className ? `${className} reader-note-ref` : "reader-note-ref";
  return className;
}

function renderLeadingGap(
  fragment: PageFragment,
  previousFragment: PageFragment | undefined,
  key: string,
  style: CSSProperties,
) {
  if (fragment.leadingGap <= 0) return null;

  return (
    <span key={key} style={style}>
      {wrapInHighlightMarks(" ", getGapHighlightMarks(fragment, previousFragment))}
    </span>
  );
}

function renderInlineFragment(
  fragment: PageFragment,
  key: string,
  style: CSSProperties,
  flushEdges?: FlushHighlightEdges,
) {
  const className = getInlineFragmentClassName(fragment);
  const content = wrapInHighlightMarks(fragment.text, fragment.highlightMarks, flushEdges);
  const anchorData = getFragmentAnchorData(fragment);
  const isSuperscript = fragment.inlineRole === "superscript";
  const isNoteRef = fragment.inlineRole === "note-ref";
  const raisePx = isSuperscript ? getInlineRaisePx(fragment.inlineRole, fragment.font) : 0;
  const noteRefMetrics = isNoteRef
    ? getNoteRefMetrics(fragment.font, measureTextWidth(fragment.text, fragment.font))
    : null;

  if (fragment.link) {
    const linkStyle =
      isSuperscript || noteRefMetrics
        ? {
            ...style,
            ...(isSuperscript
              ? {
                  display: "inline-block",
                  lineHeight: 1,
                  transform: `translateY(-${raisePx}px)`,
                }
              : {}),
            ...(noteRefMetrics
              ? {
                  boxSizing: "border-box" as const,
                  minWidth: `${noteRefMetrics.totalWidthPx}px`,
                  height: `${noteRefMetrics.heightPx}px`,
                  lineHeight: 1,
                  transform: `translateY(-${noteRefMetrics.raisePx}px)`,
                }
              : {}),
          }
        : style;
    return (
      <a
        key={key}
        href={fragment.link.href}
        style={linkStyle}
        className={className}
        {...anchorData}
      >
        {noteRefMetrics ? <NoteRefBadge>{content}</NoteRefBadge> : content}
      </a>
    );
  }

  const spanStyle = isSuperscript
    ? {
        ...style,
        display: "inline-block",
        lineHeight: 1,
        transform: `translateY(-${raisePx}px)`,
      }
    : style;

  return (
    <span key={key} style={spanStyle} className={className} {...anchorData}>
      {content}
    </span>
  );
}

const getFragmentStyle = (fragment: PageFragment) => getFragmentTypographyStyle(fragment.font);

// Shift the line box, leaving the text nodes and their selection anchors
// intact. A quote has less ink than a bracket. Let more of it hang, with
// a hard limit for large print and narrow gutters.
function punctuationHang(fragment: PageFragment | undefined, start: boolean) {
  if (!fragment || fragment.isCode || fragment.inlineRole) return 0;
  const mark = start ? fragment.text[0] : fragment.text.trimEnd().at(-1);
  if (!mark) return 0;

  let fraction: number;
  if ((start ? "“‘«‹" : "”’»›").includes(mark) || mark === '"' || mark === "'") fraction = 0.8;
  else if (!start && ".,".includes(mark)) fraction = 0.6;
  else if (!start && ":;-‐".includes(mark)) fraction = 0.35;
  else if ((start ? "([" : ")]").includes(mark)) fraction = 0.25;
  else return 0;
  return Math.min(6, measureTextWidth(mark, fragment.font) * fraction);
}

/**
 * A text slice's lines: each a `nowrap` span, so the page keeps the worker's
 * breaks. The worker's word spacing sets a justified line just short of the
 * edge, and the browser's own justification closes what canvas measurement
 * cannot see, including the small allowance for hanging punctuation.
 */
function renderSliceLines(slice: TextSlice, key: string, opticalMargins = false): ReactNode {
  return slice.lines.map((line, lineIndex) => {
    const isJustified = line.wordSpacingPx !== undefined;
    const leftHang = opticalMargins ? punctuationHang(line.fragments[0], true) : 0;
    // A ragged edge has no fixed right margin to align with.
    const rightHang =
      opticalMargins && isJustified ? punctuationHang(line.fragments.at(-1), false) : 0;
    return (
      <Fragment key={`${key}-line-${lineIndex}`}>
        <span
          data-reader-line=""
          data-reader-left-hang={leftHang || undefined}
          data-reader-hyphen={line.addsHyphen ? "" : undefined}
          style={{
            marginLeft: (line.indentPx ?? 0) - leftHang || undefined,
            marginRight: -rightHang || undefined,
            whiteSpace: "nowrap",
            ...(isJustified
              ? {
                  display: "block",
                  textAlignLast: "justify",
                  wordSpacing: `${line.wordSpacingPx}px`,
                }
              : {}),
          }}
        >
          {renderFragmentSequence(line.fragments, `${key}-line-${lineIndex}`, getFragmentStyle)}
        </span>
        {!isJustified && lineIndex < slice.lines.length - 1 ? <br /> : null}
      </Fragment>
    );
  });
}

/** A repeated header's text belongs to an earlier page: no anchors. */
function withoutAnchors(slice: TextSlice): TextSlice {
  return {
    ...slice,
    lines: slice.lines.map((line) => ({
      ...line,
      fragments: line.fragments.map(
        ({ anchorStart: _start, anchorEnd: _end, ...fragment }) => fragment,
      ),
    })),
  };
}

/**
 * The arrow keys scroll a focused wide table to its edge, and only then turn
 * the page, as they do when the table is not focused.
 */
function scrollTableByKey(event: KeyboardEvent<HTMLDivElement>) {
  const { scrollLeft, scrollWidth, clientWidth } = event.currentTarget;
  const canScroll =
    event.key === "ArrowLeft"
      ? scrollLeft > 0
      : event.key === "ArrowRight" && scrollLeft + clientWidth < scrollWidth - 1;
  if (canScroll) event.stopPropagation();
}

/**
 * The rows of a table that fit this page, at the column widths and row
 * heights the worker chose. Fixed table layout keeps the browser from
 * choosing again; rules are inset shadows, so they take no space. Each cell
 * renders its lines as a paragraph does and is its own anchor block, so
 * selection, highlights and search work as in prose. A table wider than the
 * page scrolls sideways in its slice.
 */
function TableSliceView({
  slice,
  sliceIndex,
  baseFontSize,
}: {
  slice: TableSlice;
  sliceIndex: number;
  baseFontSize: number;
}) {
  const key = `${slice.blockId}-${sliceIndex}`;
  const firstBody = slice.rows.findIndex((row) => !row.header);
  const headCount = firstBody < 0 ? slice.rows.length : firstBody;
  const renderRow = (row: TableSlice["rows"][number], inHead: boolean) => (
    <tr
      key={`${key}-row-${row.index}-${row.continued ? "c" : "s"}-${row.repeated ? "r" : "o"}`}
      data-reader-table-row={row.index}
      {...(row.repeated ? { "data-reader-table-repeated": "" } : {})}
      {...(row.continued ? { "data-reader-table-continued": "" } : {})}
      style={{ height: `${row.height}px` }}
    >
      {row.cells.map((cell) => {
        const Cell = cell.header ? "th" : "td";
        const text = row.repeated ? withoutAnchors(cell.slice) : cell.slice;
        return (
          <Cell
            key={`${key}-cell-${cell.column}`}
            colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
            rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
            scope={cell.header && inHead ? "col" : undefined}
            style={{
              padding: `${slice.cellPaddingY}px ${slice.cellPaddingX}px`,
              ...(cell.slice.textAlign !== "left"
                ? { textAlign: toCssTextAlign(cell.slice.textAlign) }
                : {}),
              ...(cell.valign ? { verticalAlign: cell.valign } : {}),
            }}
          >
            <div
              data-reader-block-id={cell.slice.blockId}
              data-reader-line-count={text.lines.length}
              data-reader-line-height={text.lineHeight}
              className="reader-table-cell-text"
              {...(row.repeated ? {} : { [CONTENT_ANCHOR_BLOCK_ID_ATTR]: cell.slice.blockId })}
              style={{
                ...getSliceBaseTypographyStyle(text, baseFontSize),
                lineHeight: `${text.lineHeight}px`,
                height: `${text.lines.length * text.lineHeight}px`,
              }}
            >
              {renderSliceLines(text, `${key}-${cell.slice.blockId}`)}
            </div>
          </Cell>
        );
      })}
    </tr>
  );

  return (
    <div
      data-reader-page-slice={sliceIndex}
      data-reader-slice-type="table"
      data-reader-block-id={slice.blockId}
      data-reader-expected-height={slice.height}
      {...(slice.overflows
        ? {
            "data-reader-table-scroll": "",
            // A keyboard can reach and scroll it; see `scrollTableByKey`.
            tabIndex: 0,
            role: "region",
            "aria-label": slice.label ?? "Table",
            onKeyDown: scrollTableByKey,
          }
        : {})}
      className={cn("reader-table-slice", {
        "reader-table-slice-scroll": slice.overflows,
      })}
      style={{ height: `${slice.height}px` }}
    >
      <table
        className="reader-table"
        aria-label={slice.label}
        style={{ width: `${slice.width}px` }}
      >
        <colgroup>
          {slice.columnWidths.map((width, column) => (
            <col key={column} style={{ width: `${width}px` }} />
          ))}
        </colgroup>
        {headCount > 0 ? (
          <thead>{slice.rows.slice(0, headCount).map((row) => renderRow(row, true))}</thead>
        ) : null}
        {headCount < slice.rows.length ? (
          <tbody>{slice.rows.slice(headCount).map((row) => renderRow(row, false))}</tbody>
        ) : null}
      </table>
    </div>
  );
}

export const PageSliceView = memo(function PageSliceView({
  slice,
  sliceIndex,
  baseFontSize,
}: PageSliceViewProps) {
  const key = `${slice.blockId}-${sliceIndex}`;

  if (slice.type === "spacer") {
    return (
      <div
        data-reader-page-slice={sliceIndex}
        data-reader-slice-type="spacer"
        data-reader-block-id={slice.blockId}
        data-reader-expected-height={slice.height}
        style={{ height: `${slice.height}px` }}
      />
    );
  }

  if (slice.type === "image") {
    return (
      <div
        data-reader-page-slice={sliceIndex}
        data-reader-slice-type="image"
        data-reader-block-id={slice.blockId}
        data-reader-expected-height={slice.height}
        className="flex w-full items-center justify-center"
        style={{ height: `${slice.height}px` }}
      >
        <LazyImage
          src={slice.src}
          alt={slice.alt ?? "Chapter image"}
          width={slice.width}
          height={slice.height}
          style={{
            objectFit: "contain",
          }}
        />
      </div>
    );
  }

  if (slice.type === "table") {
    return <TableSliceView slice={slice} sliceIndex={sliceIndex} baseFontSize={baseFontSize} />;
  }

  const textAlign =
    slice.renderMode === "manual-justify"
      ? "left"
      : HEADING_TAGS.has(slice.tag) &&
          (slice.textAlign === "justify" || slice.textAlign === "justify-knuth-plass")
        ? "left"
        : toCssTextAlign(slice.textAlign);

  return (
    <p
      data-reader-page-slice={sliceIndex}
      data-reader-slice-type="text"
      data-reader-block-id={slice.blockId}
      data-reader-line-count={slice.lines.length}
      data-reader-line-height={slice.lineHeight}
      data-reader-expected-height={slice.lines.length * slice.lineHeight}
      className={cn("m-0 box-border text-foreground", {
        "reader-blockquote": slice.tag === "blockquote" && !slice.publisherStyle,
        "reader-figcaption": slice.tag === "figcaption",
      })}
      {...{ [CONTENT_ANCHOR_BLOCK_ID_ATTR]: slice.blockId }}
      // There is a difference between the line height CSS property and the actual line height
      // that is rendered out.
      // For instance, with "Iowan Old Style" font on 17px, the rendered height of the box is
      // always 0.5px taller than the line height. E.g. 25px line height renders at 25.5px,
      // 24px line height renders at 24.5px, 28px line height renders at 28.5px, and so on.
      // Thus we need to set the `height` property to match the number of lines and line height
      // such that we don't get overflow in these cases.
      style={{
        // The block's own inline strut participates in native line layout, so
        // it needs to use the same base font as the rendered text fragments.
        ...getSliceBaseTypographyStyle(slice, baseFontSize),
        lineHeight: `${slice.lineHeight}px`,
        height: `${slice.lines.length * slice.lineHeight}px`,
        textAlign,
        marginLeft: slice.marginLeftPx !== undefined ? `${slice.marginLeftPx}px` : undefined,
        marginRight: slice.marginRightPx !== undefined ? `${slice.marginRightPx}px` : undefined,
      }}
    >
      {renderSliceLines(
        slice,
        key,
        slice.tag === "p" && textAlign !== "center" && textAlign !== "right",
      )}
    </p>
  );
});
