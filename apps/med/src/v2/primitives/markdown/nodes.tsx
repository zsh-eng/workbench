import "@workbench/markdown-reader/marks.css";
import { AnnotationText } from "@/v2/primitives/Annotation";
import { ThreadFile } from "@/v2/primitives/markdown/ThreadFile";
import * as stylex from "@stylexjs/stylex";
import { createElement, Fragment, type ReactNode } from "react";
import {
  isWikiAddress,
  wikiTarget,
  classesOf,
  languageOf,
  textOf,
  type MarkdownElement,
  type MarkdownNode,
} from "@/v2/behaviors/markdown";
import { MarkdownTable } from "@/v2/primitives/markdown/MarkdownTable";
import { Formula } from "@/v2/primitives/markdown/Formula";
import { MermaidDiagram } from "@/v2/theme/diagram";
import { useCodeTokens } from "@/v2/primitives/markdown/use-code-tokens";
import { tooltip } from "@/v2/primitives/Tooltip";
import { V2Icon } from "@/v2/theme/icons";
import { descriptionImageUrl } from "@/web/data/live-pull-request";
import { medLink } from "@/v2/behaviors/med-link";
import { text } from "@/v2/theme/shared";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";

/**
 * What a block needs from its surface, as plain values: a block is drawn
 * again only when one of them changes. A link says what it opens in a
 * `data-md-*` attribute, and the surface's one click handler opens it.
 */
export interface NodeContext {
  /** Before every id, so that two documents on a page do not share one. */
  idPrefix: string;
  /** A `[[wiki link]]` opens a note. Otherwise its address is not one that Med opens. */
  wikiLinks: boolean;
  /** A relative link opens a file. Otherwise it is text. */
  fileLinks: boolean;
  /** A path in the label of another link must not become a second button. */
  insideLink?: boolean;
  /** The note that the images of a vault are read for. */
  vaultDocument?: string;
  /** How many lists are around the node. */
  listDepth: number;
  /**
   * The node is a row of a page (`DocumentView`): the page sets the space
   * around it, and its headings are a page's.
   */
  page?: boolean;
  wideTables?: boolean;
  tableSource?: string;
  /** The thread that is open: its words are marked more. */
  pullDescription?: string;
  activeComment?: string;
}

/**
 * The URL that an image loads from, as classic Med decides it
 * (`web/markdown/images.ts`): another site's https image, a small data image,
 * or a vault's image through the host. Any other source is not loaded.
 */
function imageUrl(raw: string, vaultDocument: string | undefined): string | undefined {
  if (isWikiAddress(raw)) {
    const href = wikiTarget(raw);
    return vaultDocument && href !== undefined
      ? `/api/vault/image?${new URLSearchParams({ document: vaultDocument, href, syntax: "wiki" })}`
      : undefined;
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      return url.origin === location.origin ? undefined : url.href;
    } catch {
      return undefined;
    }
  }
  if (
    /^data:image\/(png|jpeg|gif|webp|avif);base64,[a-z\d+/=\s]+$/i.test(raw) &&
    raw.length < 2_000_000
  )
    return raw;
  if (vaultDocument && !/^(?:[a-z][\w+.-]*:|\/)/i.test(raw))
    return `/api/vault/image?${new URLSearchParams({ document: vaultDocument, href: raw, syntax: "markdown" })}`;
  return undefined;
}

function image(node: MarkdownElement, key: number, context: NodeContext): ReactNode {
  const raw = String(node.properties.src ?? "");
  const alt = String(node.properties.alt ?? "");
  const url =
    context.pullDescription && /^https?:\/\//i.test(raw)
      ? descriptionImageUrl(context.pullDescription, raw)
      : imageUrl(raw, context.vaultDocument);
  if (!url)
    return (
      <span
        key={key}
        data-md-skip
        {...tooltip("This image is not loaded")}
        {...stylex.props(styles.imageNone)}
      >
        {alt || raw}
      </span>
    );
  const width = Number(node.properties.width) || undefined;
  const height = Number(node.properties.height) || undefined;
  return (
    <img
      key={key}
      src={url}
      alt={alt}
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      {...stylex.props(styles.image)}
    />
  );
}

function link(node: MarkdownElement, key: number, context: NodeContext): ReactNode {
  const href = String(node.properties.href ?? "");
  const inside = renderNodes(node.children, { ...context, insideLink: true });
  const id = node.properties.id ? context.idPrefix + String(node.properties.id) : undefined;
  // Raw HTML never renders, and only these schemes leave the window.
  const internal = typeof location !== "undefined" && medLink(href, location.origin);
  if (internal || /^(https?:|mailto:)/i.test(href))
    return (
      <a
        key={key}
        href={href}
        target={internal ? undefined : "_blank"}
        rel="noopener noreferrer"
        {...stylex.props(styles.link)}
      >
        {inside}
      </a>
    );
  const note = context.wikiLinks ? wikiTarget(href) : undefined;
  if (note !== undefined)
    return (
      <button key={key} type="button" data-md-wiki={note} {...stylex.props(styles.wikiLink)}>
        <V2Icon name="note" size={11} xstyle={styles.wikiLinkIcon} />
        {inside}
      </button>
    );
  if (href.startsWith("#")) {
    // A footnote's own id, or a heading by its words.
    const name = href.slice(1);
    const target =
      context.idPrefix +
      (/^(?:user-content-|fn-|fnref-|footnote-label)/.test(name)
        ? name
        : `md-${name.replace(/^md-/, "")}`);
    return (
      <a
        key={key}
        id={id}
        href={`#${target}`}
        data-md-anchor={target}
        aria-label={node.properties.ariaLabel ? String(node.properties.ariaLabel) : undefined}
        {...stylex.props(styles.link)}
      >
        {inside}
      </a>
    );
  }
  if (href && context.fileLinks && !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(href))
    return (
      <button key={key} type="button" data-md-file={href} {...stylex.props(styles.fileLink)}>
        {inside}
      </button>
    );
  // A link that Med cannot open here is its words.
  const fallback = (
    <span
      key={key}
      {...tooltip(href && !isWikiAddress(href) ? `Relative link: ${href}` : undefined)}
    >
      {inside}
    </span>
  );
  return href && !isWikiAddress(href) ? (
    <ThreadFile key={key} value={href} fallback={fallback}>
      {inside}
    </ThreadFile>
  ) : (
    fallback
  );
}

function codeBlock(node: MarkdownElement, key: number, flush: boolean): ReactNode {
  const code = node.children.find(
    (child): child is MarkdownElement => child.type === "element" && child.tagName === "code",
  );
  const language = code ? languageOf(code) : "text";
  const source = textOf(node).replace(/\n$/, "");
  if (language === "mermaid")
    return (
      <MermaidDiagram
        key={key}
        source={source}
        streaming={!!node.properties.dataDiagramStreaming}
      />
    );
  if (language === "math") return <Formula key={key} tex={source} display />;
  return (
    <div
      key={key}
      data-slot="code-block"
      data-language={language}
      {...stylex.props(styles.code, flush && styles.flush)}
    >
      <div data-md-skip {...stylex.props(text.mono, styles.codeLanguage)}>
        {language}
      </div>
      <CodeSource source={source} language={language} />
    </div>
  );
}

/**
 * A code block's lines, in the colours of Pierre's highlighter: the text
 * alone until the language is loaded. The words are the same in both, so a
 * selection and a match of find are at the same place.
 */
function CodeSource({ source, language }: { source: string; language: string }) {
  const lines = useCodeTokens(source, language);
  return (
    <pre {...stylex.props(text.mono, styles.codeSource)}>
      {lines
        ? lines.map((line, at) => (
            // A line keeps its place in a block that grows at its end.
            // oxlint-disable-next-line react/no-array-index-key
            <Fragment key={at}>
              {at > 0 && "\n"}
              {line.map((token, part) => (
                <span
                  // oxlint-disable-next-line react/no-array-index-key
                  key={part}
                  {...stylex.props(
                    token.color !== undefined && styles.token(token.color),
                    token.italic && styles.tokenItalic,
                    token.bold && styles.tokenBold,
                    token.underline && styles.tokenUnderline,
                  )}
                >
                  {token.text}
                </span>
              ))}
            </Fragment>
          ))
        : source}
    </pre>
  );
}

/** The elements of a list or of a table's part: the line breaks between them are not text. */
const withoutSpace = (nodes: readonly MarkdownNode[]) =>
  nodes.filter((node) => node.type !== "text" || node.value.trim() !== "");

/** One node of a document as React, with the type and the rhythm of prose. */
function renderNode(node: MarkdownNode, key: number, given: NodeContext): ReactNode {
  if (node.type === "text")
    return !given.insideLink && node.value.includes(":codex-annotation{") ? (
      <AnnotationText key={key} value={node.value} />
    ) : (
      node.value
    );
  if (node.type !== "element") return null;
  const { tagName, properties } = node;
  const classes = classesOf(node);
  // A page's row has no space of its own. What is inside it has.
  const row = given.page === true;
  const context =
    row || given.wideTables || given.tableSource
      ? { ...given, page: false, wideTables: false, tableSource: undefined }
      : given;
  const id = properties.id ? context.idPrefix + String(properties.id) : undefined;
  const plain = (
    tag: string,
    style: stylex.StyleXStyles,
    more?: Record<string, unknown>,
    children: ReactNode[] = renderNodes(node.children, context),
  ) =>
    createElement(
      tag,
      {
        key,
        ...stylex.props(
          style,
          row && (tag === "ul" || tag === "ol" ? styles.flushList : styles.flush),
        ),
        ...more,
      },
      ...children,
    );

  switch (tagName) {
    case "p":
      return plain("p", styles.paragraph);
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      // The name of the footnotes is for a screen reader; the section says it.
      if (classes.includes("sr-only")) return null;
      const level =
        tagName === "h1"
          ? styles.heading1
          : tagName === "h2"
            ? styles.heading2
            : tagName === "h3"
              ? styles.heading3
              : styles.heading4;
      const page =
        tagName === "h1"
          ? styles.pageHeading1
          : tagName === "h2"
            ? styles.pageHeading2
            : tagName === "h3"
              ? styles.pageHeading3
              : styles.pageHeading4;
      return plain(
        tagName,
        [styles.heading, level, row && page, row && tagName === "h1" && text.documentTitle],
        { id },
      );
    }
    case "ul":
    case "ol": {
      const inner = { ...context, listDepth: context.listDepth + 1 };
      return plain(
        tagName,
        [
          styles.list,
          context.listDepth > 0 && styles.listInList,
          classes.includes("contains-task-list") && styles.taskList,
        ],
        { start: typeof properties.start === "number" ? properties.start : undefined },
        renderNodes(withoutSpace(node.children), inner),
      );
    }
    case "li":
      return plain("li", [styles.item, classes.includes("task-list-item") && styles.task], { id });
    case "input":
      return (
        <input
          key={key}
          type="checkbox"
          checked={Boolean(properties.checked)}
          disabled
          readOnly
          {...stylex.props(styles.checkbox)}
        />
      );
    case "blockquote":
      return plain("blockquote", styles.quote);
    case "strong":
      return plain("strong", styles.strong);
    case "em":
      return plain("em", styles.emphasis);
    case "del":
    case "s":
      return plain("del", styles.deleted);
    case "kbd":
    case "sub":
    case "sup":
      return createElement(
        tagName,
        { key, "data-md-mark": "", ...stylex.props(tagName === "kbd" && styles.inlineMark) },
        ...renderNodes(node.children, context),
      );
    case "hr":
      return plain("hr", styles.rule, undefined, []);
    case "br":
      return <br key={key} />;
    case "wbr":
      return <wbr key={key} />;
    case "table":
      return (
        <MarkdownTable key={key} page={row} wide={given.wideTables} source={given.tableSource}>
          {renderNodes(withoutSpace(node.children), context)}
        </MarkdownTable>
      );
    case "caption":
      return plain("caption", styles.caption);
    case "thead":
    case "tfoot":
    case "tbody":
    case "tr":
      return plain(
        tagName,
        styles.tablePart,
        undefined,
        renderNodes(withoutSpace(node.children), context),
      );
    case "th":
    case "td":
      return plain(tagName, [styles.cell, tagName === "th" && styles.cellHead], {
        align: properties.align,
        colSpan: properties.colSpan,
        rowSpan: properties.rowSpan,
        scope: properties.scope,
      });
    case "details":
      return plain("details", styles.fold, { open: properties.open === true ? true : undefined });
    case "summary":
      return plain("summary", styles.foldSummary);
    case "section":
      return plain("section", classes.includes("footnotes") ? styles.footnotes : styles.section);
    case "a":
      return link(node, key, context);
    case "img":
      return image(node, key, context);
    case "pre":
      return codeBlock(node, key, row);
    case "code":
      if (classes.includes("language-math"))
        return <Formula key={key} tex={textOf(node)} display={classes.includes("math-display")} />;
      {
        const code = plain("code", [text.mono, styles.inlineCode], undefined, [textOf(node)]);
        const value = textOf(node);
        return context.insideLink || !/[./]/.test(value) ? (
          code
        ) : (
          <ThreadFile key={key} value={value} fallback={code} inline>
            {value}
          </ThreadFile>
        );
      }
    case "mark": {
      // The words of a comment (`behaviors/markdown.ts`). A click opens its thread.
      const comment =
        properties.dataComment === undefined ? undefined : String(properties.dataComment);
      const on = comment !== undefined && comment === context.activeComment;
      return plain(
        "mark",
        [
          styles.mark,
          comment !== undefined && styles.markComment,
          properties.dataResolved === true && styles.markResolved,
          on && styles.markOn,
        ],
        { "data-comment": comment, "data-active": on ? "true" : undefined },
      );
    }
    // Raw HTML that renders nothing.
    case "template":
      return null;
    default:
      return <Fragment key={key}>{renderNodes(node.children, context)}</Fragment>;
  }
}

export function renderNodes(nodes: readonly MarkdownNode[], context: NodeContext): ReactNode[] {
  return nodes.map((node, index) => renderNode(node, index, context));
}

const styles = stylex.create({
  paragraph: {
    marginTop: 0,
    marginInline: 0,
    marginBottom: { default: 10, ":last-child": 0 },
  },
  heading: {
    marginTop: { default: 16, ":first-child": 0 },
    marginInline: 0,
    marginBottom: 8,
    fontWeight: 600,
    letterSpacing: "-0.02em",
    lineHeight: 1.3,
  },
  heading1: { fontSize: 17 },
  heading2: { fontSize: 14.5 },
  heading3: { fontSize: 13.5 },
  heading4: { fontSize: 13.5, color: tokens.muted },

  // A page's headings: a title, a section, a part.
  pageHeading1: { scrollMarginTop: 32 },
  pageHeading2: {
    fontSize: 19,
    lineHeight: "28px",
    letterSpacing: "-0.01em",
    scrollMarginTop: 32,
  },
  pageHeading3: {
    fontSize: 16,
    lineHeight: "26px",
    letterSpacing: "-0.005em",
    scrollMarginTop: 32,
  },
  pageHeading4: { fontSize: 15.5, lineHeight: "26px", letterSpacing: 0, scrollMarginTop: 32 },
  // A row of a page: the page sets the space above it. The two sides are
  // named, so that they win over an element's own `marginTop` and `marginBottom`.
  flush: { marginTop: 0, marginBottom: 0 },
  // A list's first and last item have a space of their own (`item`), which
  // is not a space of the row: the list takes it back.
  flushList: { marginTop: -3, marginBottom: -3 },

  // Marked words. The tint goes with each line of the words.
  mark: {
    paddingBlock: 3,
    paddingInline: 1,
    borderRadius: 3,
    backgroundColor: tokens.mark,
    color: "inherit",
    boxDecorationBreak: "clone",
  },
  markComment: { cursor: "pointer" },
  // A resolved thread's words are quiet until the thread is open.
  markResolved: {
    backgroundColor: "transparent",
    textDecorationLine: "underline",
    textDecorationStyle: "dotted",
    textDecorationColor: tokens.lineStrong,
    textUnderlineOffset: "0.25em",
  },
  markOn: { backgroundColor: tokens.markOn, textDecorationLine: "none" },

  strong: { fontWeight: 600 },
  emphasis: { fontStyle: "italic" },
  deleted: { color: tokens.muted, textDecorationLine: "line-through" },
  inlineMark: {
    "--md-key-font": font.ui,
    "--md-key-line": tokens.lineStrong,
    "--md-key-ink": tokens.muted,
  },
  // Inline code follows the size of its prose: 0.867em is 12.6px in a thread.
  inlineCode: {
    fontSize: "0.867em",
    paddingBlock: "0.1em",
    paddingInline: "0.3em",
    borderRadius: radius.xs,
    backgroundColor: `color-mix(in srgb, ${tokens.text} 6%, transparent)`,
    color: tokens.text,
  },

  link: {
    color: tokens.accent,
    textDecorationLine: { default: "none", ":hover": "underline" },
    textUnderlineOffset: "0.18em",
    overflowWrap: "anywhere",
  },
  // A link to a file, which a button opens: it reads as a link in its line.
  fileLink: {
    display: "inline",
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.accent,
    fontFamily: "inherit",
    fontSize: "inherit",
    textAlign: "inherit",
    textDecorationLine: { default: "none", ":hover": "underline" },
    textUnderlineOffset: "0.18em",
    cursor: "pointer",
  },
  wikiLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    paddingBlock: 0,
    paddingInline: 4,
    marginBlock: 0,
    marginInline: 1,
    borderRadius: 4,
    borderWidth: 0,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.lineStrong,
    backgroundColor: tokens.fill,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: "0.93em",
    fontWeight: 480,
    cursor: "pointer",
  },
  wikiLinkIcon: { color: tokens.muted },

  list: {
    marginTop: 6,
    marginInline: 0,
    marginBottom: { default: 10, ":last-child": 0 },
    paddingLeft: 20,
  },
  listInList: { marginTop: 2, marginBottom: 2 },
  taskList: { paddingLeft: "0.2em", listStyleType: "none" },
  item: { marginBlock: 3, marginInline: 0 },
  task: { listStyleType: "none" },
  checkbox: {
    width: "0.95em",
    height: "0.95em",
    marginBlock: 0,
    marginLeft: 0,
    marginRight: "0.5em",
    verticalAlign: "-0.1em",
    accentColor: tokens.accent,
  },

  quote: {
    marginBlock: 10,
    marginInline: 0,
    paddingBlock: 4,
    paddingInline: 12,
    borderLeftWidth: 2,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.lineStrong,
    color: tokens.muted,
  },
  rule: {
    height: 1,
    marginBlock: 16,
    marginInline: 0,
    borderWidth: 0,
    backgroundColor: tokens.line,
  },

  tablePart: {},
  caption: { paddingBottom: 6, textAlign: "left", fontWeight: 560 },
  cell: {
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    textAlign: "left",
  },
  cellHead: { borderBottomColor: tokens.lineStrong },

  fold: { marginBlock: 10, marginInline: 0 },
  foldSummary: { cursor: "pointer", color: tokens.muted },
  section: {},
  footnotes: {
    marginTop: "1.6em",
    paddingTop: "0.9em",
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
    fontSize: "0.9em",
    color: tokens.muted,
  },

  image: { maxWidth: "100%", height: "auto", borderRadius: 6, verticalAlign: "middle" },
  imageNone: { color: tokens.faint, fontStyle: "italic" },

  // A code block: its language, then its source on a code surface.
  code: {
    marginBlock: 10,
    marginInline: 0,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.codeBg,
    overflow: "hidden",
  },
  codeLanguage: {
    paddingBlock: 4,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    fontSize: 11,
    color: tokens.faint,
  },
  token: (color: string) => ({ color }),
  tokenItalic: { fontStyle: "italic" },
  tokenBold: { fontWeight: 600 },
  tokenUnderline: { textDecorationLine: "underline" },
  codeSource: {
    marginBlock: 0,
    marginInline: 0,
    paddingBlock: 10,
    paddingInline: 12,
    fontSize: 12,
    lineHeight: 1.55,
    overflowX: "auto",
    color: tokens.text,
  },
});
