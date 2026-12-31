import { isPipeTable } from "@/web/markdown/copy";
import { isUnclosedFence } from "@/web/markdown/words/fences";
import type { Element, ElementContent, RootContent } from "hast";
// The one parser that Med has: Pierre Words, GitHub's Markdown, with classic
// Med's steps for math, wiki links, folds and a description's images. It is
// pure, so it runs here and in a test.
import { frontMatter } from "@/shared/front-matter";
import { hasPromptMarkdown, keepLineBreaks } from "@/web/markdown/user-markdown";
import { wordsTree } from "@/web/markdown/words/tree";
import { MARK, readComments, type CommentThread } from "@/v2/behaviors/markdown-comments";

export { frontMatter };

/** Native selection and the comment writer need the same word boundaries. */
export function endsMarkdownLine(tag: string) {
  return /^(?:br|p|li|tr|td|th|caption|div|pre|h[1-6]|blockquote|ul|ol|table|summary|details|section)$/i.test(
    tag,
  );
}

export type MarkdownNode = ElementContent;
export type MarkdownElement = Element;

/**
 * Where the Markdown is from, which decides how Words reads it:
 * - `document`: a file or a note. A single `$` starts math.
 * - `reply`: a message of a thread. Only `$$` starts math, and a tight
 *   `$a+b$` is promoted while `$HOME` and prices stay text.
 * - `description`: a pull request's body. As a reply, and its `<img>` tags
 *   are images.
 */
export type MarkdownKind = "document" | "reply" | "description";

export interface MarkdownOptions {
  kind?: MarkdownKind;
  /** The agent can still append to the last code block of this reply. */
  streaming?: boolean;
  /** `[[wiki links]]` and `![[embeds]]` are links and images, as in a vault. */
  wikiLinks?: boolean;
  /**
   * The file holds its comments (`markdown-comments.ts`): the marked words
   * are `mark` elements that name their thread in `dataComment` (and say
   * `dataResolved` when the thread is resolved, and name in `dataWithin` the
   * threads whose words are around them), and the threads are in the
   * document, not in its blocks.
   */
  comments?: boolean;
  /**
   * The fields at the start of the file (`frontMatter`) are not drawn: they
   * are in the document's `meta`. A page of a file asks for this
   * (`DocumentView`). Without it the lines are drawn as classic Med draws them.
   */
  fields?: boolean;
}

/** One top-level block of a document. */
export interface MarkdownBlock {
  /**
   * What the block draws, apart from its place in the source. Two blocks with
   * the same signature draw the same, so a block that did not change is not
   * drawn again when the text around it changes.
   */
  signature: string;
  /**
   * Its tag, and which one of that tag it is. A reply that streams changes
   * its last block with each update: the block keeps its key, so React
   * changes its text in place. A code block or a diagram keeps its key while
   * paragraphs come and go above it.
   */
  key: string;
  node: MarkdownElement;
  /** The exact pipe table, for pasting it back into Markdown. */
  tableSource?: string;
  /** Its first and last line in the source, from 1. */
  start: number;
  end: number;
  /** The threads that have their mark in the block or after it, in their order. */
  comments: string[];
}

export interface MarkdownHeading {
  id: string;
  text: string;
  level: number;
  line: number;
}

export interface MarkdownDocument {
  blocks: MarkdownBlock[];
  headings: MarkdownHeading[];
  /** The threads of a file that holds its comments. */
  threads: CommentThread[];
  /** The fields at the start of a file (`frontMatter`), when it has them. */
  meta?: Record<string, string>;
}

/** The words of a node, without its marks. */
export const textOf = (node: RootContent): string =>
  node.type === "text" ? node.value : "children" in node ? node.children.map(textOf).join("") : "";

export const classesOf = (node: MarkdownElement): string[] =>
  Array.isArray(node.properties.className) ? node.properties.className.map(String) : [];

/** The language of a code block's `code`, or of inline code that Words marked. */
export const languageOf = (code: MarkdownElement): string =>
  classesOf(code)
    .find((name) => name.startsWith("language-"))
    ?.slice("language-".length) ?? "text";

const WIKI = "med-vault:wiki:";
/** True for the address that Words gives a `[[wiki link]]` or an `![[embed]]`. */
export const isWikiAddress = (address: string) => address.startsWith(WIKI);
/**
 * The note or the file that a wiki address names. An address that is not one,
 * or that does not decode (a description can hold `med-vault:wiki:%`), names
 * nothing.
 */
export function wikiTarget(address: string): string | undefined {
  if (!isWikiAddress(address)) return undefined;
  try {
    return decodeURIComponent(address.slice(WIKI.length));
  } catch {
    return undefined;
  }
}

/** The node as text: its tags, its properties and its words, without its lines. */
function signatureOf(node: RootContent): string {
  if (node.type === "text") return JSON.stringify(node.value);
  if (node.type !== "element") return "";
  let properties = "";
  for (const [name, value] of Object.entries(node.properties))
    if (name !== "dataSourceLine" && name !== "dataSourceEnd")
      properties += ` ${name}=${JSON.stringify(value)}`;
  return `<${node.tagName}${properties}>${node.children.map(signatureOf).join("")}</${node.tagName}>`;
}

/** A heading's id, as classic Med writes it: `md-` and its words, numbered when they repeat. */
function nameHeadings(
  nodes: RootContent[],
  headings: MarkdownHeading[],
  slugs: Map<string, number>,
) {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    if (/^h[1-6]$/.test(node.tagName) && !classesOf(node).includes("sr-only")) {
      const text = textOf(node);
      const slug =
        text
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s-]/gu, "")
          .trim()
          .replace(/\s+/g, "-") || "section";
      const seen = slugs.get(slug) ?? 0;
      slugs.set(slug, seen + 1);
      const id = `md-${slug}${seen ? `-${seen}` : ""}`;
      node.properties.id = id;
      headings.push({
        id,
        text,
        level: Number(node.tagName[1]),
        line: node.position?.start.line ?? 1,
      });
    } else nameHeadings(node.children, headings, slugs);
  }
}

const MARKS = new RegExp(
  `${MARK.open}([^${MARK.named}]*)${MARK.named} ?| ?${MARK.close}|${MARK.point}([^${MARK.named}]*)${MARK.named}`,
  "g",
);
/** A comment on a block: its place in the text, which draws nothing. */
const POINT = "med-comment";

/**
 * Puts the marked words of a block in `mark` elements. A mark can go through
 * bold words or a link, so each run of its text is one element. `open` holds
 * the marks around the node, the inner one last.
 */
function placeMarks(
  nodes: ElementContent[],
  open: string[],
  found: string[],
  resolved: ReadonlySet<string>,
): ElementContent[] {
  const placed: ElementContent[] = [];
  const words = (value: string) => {
    if (!value) return;
    const inner = open.at(-1);
    placed.push(
      inner === undefined
        ? { type: "text", value }
        : {
            type: "element",
            tagName: "mark",
            properties: {
              dataComment: inner,
              ...(resolved.has(inner) ? { dataResolved: true } : {}),
              // The words of a comment inside another one's are also the other one's.
              ...(open.length > 1 ? { dataWithin: open.slice(0, -1).join(" ") } : {}),
            },
            children: [{ type: "text", value }],
          },
    );
  };
  for (const node of nodes) {
    if (node.type === "element") {
      node.children = placeMarks(node.children, open, found, resolved);
      placed.push(node);
      continue;
    }
    if (node.type !== "text") continue;
    let from = 0;
    for (const mark of node.value.matchAll(MARKS)) {
      words(node.value.slice(from, mark.index));
      from = mark.index + mark[0].length;
      const id = mark[1] ?? mark[2];
      if (id === undefined) open.pop();
      else {
        if (!found.includes(id)) found.push(id);
        if (mark[1] !== undefined) open.push(id);
        else
          placed.push({
            type: "element",
            tagName: POINT,
            properties: { dataComment: id },
            children: [],
          });
      }
    }
    words(node.value.slice(from));
  }
  return placed;
}

/** True for a paragraph that holds only the ids of comments on the block before it. */
const isPoints = (node: Element) =>
  node.tagName === "p" &&
  node.children.length > 0 &&
  node.children.every((child) =>
    child.type === "element"
      ? child.tagName === POINT
      : child.type === "text" && !child.value.trim(),
  );

/** Mark an unfinished diagram before comparing block signatures. Closing
 * the fence may change no source characters inside the block. */
function markOpenDiagram(nodes: readonly RootContent[], lines: readonly string[]) {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    if (node.tagName === "pre") {
      const code = node.children[0];
      if (
        code?.type === "element" &&
        languageOf(code) === "mermaid" &&
        isUnclosedFence(lines, node.position)
      )
        node.properties.dataDiagramStreaming = true;
    } else if (node.children.length) markOpenDiagram(node.children, lines);
  }
}

/** A document's blocks and headings. An empty heading is not a block. */
export function parseMarkdown(
  markdown: string,
  {
    kind = "document",
    streaming = false,
    wikiLinks = false,
    comments = false,
    fields = false,
  }: MarkdownOptions = {},
): MarkdownDocument {
  const commented = comments ? readComments(markdown) : undefined;
  // The lines of the fields are blank lines for the parser, so every block keeps its line.
  const front = fields ? frontMatter(markdown) : undefined;
  let source = commented?.body ?? markdown;
  if (front) {
    let from = 0;
    for (let line = 0; line < front.lines && from >= 0; line++)
      from = source.indexOf("\n", from) + 1 || -1;
    source = "\n".repeat(front.lines) + (from < 0 ? "" : source.slice(from));
  }
  const tree = wordsTree(source, {
    vault: wikiLinks,
    plainDollars: kind !== "document",
    smartDollars: kind === "reply",
    htmlImages: kind === "description",
  });
  if (streaming && source.includes("mermaid"))
    markOpenDiagram(tree.children, source.split(/\r?\n/));
  // The marks go first: a heading's words do not hold a mark's characters.
  const marks = new Map<RootContent, string[]>();
  if (commented) {
    const resolved = new Set(
      commented.threads.filter((thread) => thread.resolved).map((thread) => thread.id),
    );
    for (const node of tree.children)
      if (node.type === "element") {
        const found: string[] = [];
        // A mark that an edit left open ends with its block.
        node.children = placeMarks(node.children, [], found, resolved);
        marks.set(node, found);
      }
  }
  const headings: MarkdownHeading[] = [];
  nameHeadings(tree.children, headings, new Map());
  let sourceLines: string[] | undefined;
  const blocks: MarkdownBlock[] = [];
  const counts = new Map<string, number>();
  let previousEnd = 0;
  for (const node of tree.children) {
    if (node.type !== "element") continue;
    const marked = marks.get(node) ?? [];
    const before = blocks.at(-1);
    if (commented && before && isPoints(node)) {
      before.comments.push(...marked.filter((id) => !before.comments.includes(id)));
      continue;
    }
    if (/^h[1-6]$/.test(node.tagName) && !textOf(node).trim()) continue;
    // The footnotes have no place in the source: they follow the last block.
    const start = node.position?.start.line ?? previousEnd + 1;
    const end = node.position?.end.line ?? start;
    previousEnd = end;
    const nth = counts.get(node.tagName) ?? 0;
    counts.set(node.tagName, nth + 1);
    let tableSource: string | undefined;
    if (node.tagName === "table" && !marked.length && node.position) {
      const lines = (sourceLines ??= source.split(/\r?\n/));
      // A pipe table carries its Markdown to the clipboard. A table made
      // from HTML copies only the visible cells, never the original tags.
      if (isPipeTable(lines[start - 1], lines[start]))
        tableSource = lines.slice(start - 1, end).join("\n");
    }
    blocks.push({
      tableSource,
      signature: signatureOf(node),
      key: `${node.tagName}:${nth}`,
      node,
      start,
      end,
      comments: marked,
    });
  }
  return {
    blocks,
    headings: headings.filter((heading) => heading.text.trim()),
    threads: commented?.threads ?? [],
    ...(front ? { meta: front.fields } : {}),
  };
}

/**
 * What the user typed, as Markdown with the line breaks that they typed, or
 * `undefined` when it holds no Markdown: then it is plain text, and `<Foo>`
 * in it is words. Classic Med decides the same (`web/markdown/user-markdown.ts`).
 */
export const promptMarkdown = (text: string): string | undefined =>
  hasPromptMarkdown(text) ? keepLineBreaks(text) : undefined;
