import {
  parseMarkdown,
  textOf,
  type MarkdownNode,
  type MarkdownOptions,
} from "@/v2/behaviors/markdown";
import {
  addComment,
  type CommentEdit,
  type CommentMessage,
} from "@/v2/behaviors/markdown-comments";

/**
 * A comment on the words that the reader selected in the page.
 *
 * The page knows the words as it draws them, and the file has them with
 * their Markdown. So this finds the words in the file, adds the mark, and
 * then reads the new file: the edit stands only if the page of the new file
 * has the same words and the mark is on the selected ones. A selection that
 * Markdown cannot mark (half of a link, half of bold words) is widened by its
 * marks, or refused.
 */

/** Where the reader's selection is: a block, by its lines, and the words. */
export interface SelectedWords {
  /** The block's first and last line in the file, from 1. */
  start: number;
  end: number;
  /** The selected words, as the page shows them. */
  words: string;
  /** How many times the same words are in the block before the selected ones. */
  earlier: number;
}

/** One space for each run of spaces and line ends, and where each character was. */
function flatten(text: string): { flat: string; at: number[] } {
  let flat = "";
  const at: number[] = [];
  for (let index = 0; index < text.length; index++) {
    const space = /\s/.test(text[index]!);
    if (space && flat.endsWith(" ")) continue;
    flat += space ? " " : text[index];
    at.push(index);
  }
  return { flat, at };
}
const flat = (text: string) => flatten(text).flat.trim();

/** The words of a block of the page, by its first line. */
function blockText(markdown: string, start: number, options: MarkdownOptions) {
  const block = parseMarkdown(markdown, { ...options, comments: true }).blocks.find(
    (candidate) => candidate.start === start,
  );
  return block && { text: textOf(block.node), node: block.node };
}

/** The words that a thread's marks are on, in a block. */
function markedText(node: MarkdownNode, id: string): string {
  if (node.type !== "element") return "";
  if (node.tagName === "mark" && node.properties.dataComment === id) return textOf(node);
  return node.children.map((child) => markedText(child, id)).join("");
}

const REFUSED = "A comment cannot be on these words. Select whole words of one paragraph.";
/** The characters that open and close a run of styled words. */
const STYLE = /[*_~]/;

export function commentOnSelection(
  given: string,
  selected: SelectedWords,
  message: CommentMessage,
  options: MarkdownOptions = {},
): CommentEdit {
  const markdown = given.replace(/\r\n?/g, "\n");
  const wanted = flat(selected.words);
  const before = blockText(markdown, selected.start, options);
  if (!wanted || !before) return { ok: false, reason: REFUSED };

  // The selected words in the block's words.
  const page = flatten(before.text);
  let found = -1;
  for (let count = 0; count <= selected.earlier; count++) {
    found = page.flat.indexOf(wanted, found + 1);
    if (found < 0) return { ok: false, reason: REFUSED };
  }
  const first = page.at[found]!;
  const last = page.at[found + wanted.length - 1]!;

  // The block's words are in its source in the same order, with Markdown
  // between them: walk both, and note where each word character is.
  const lines = markdown.split("\n");
  const offset =
    lines.slice(0, selected.start - 1).join("\n").length + (selected.start > 1 ? 1 : 0);
  const source = lines.slice(selected.start - 1, selected.end).join("\n");
  let cursor = 0;
  let from = -1;
  let to = -1;
  for (let index = 0; index <= last; index++) {
    const character = before.text[index]!;
    if (/\s/.test(character)) continue;
    const next = source.indexOf(character, cursor);
    if (next < 0) return { ok: false, reason: REFUSED };
    if (index === first) from = next;
    if (index === last) to = next + 1;
    cursor = next + 1;
  }
  if (from < 0 || to < 0) return { ok: false, reason: REFUSED };

  // The marks of styled words go with the words: `**bold**` whole, not `bold**`.
  const tries: [number, number][] = [];
  let left = from;
  for (let wide = 0; wide < 4; wide++) {
    let right = to;
    for (let more = 0; more < 4; more++) {
      tries.push([left, right]);
      if (!STYLE.test(source[right] ?? "")) break;
      right++;
    }
    if (!STYLE.test(source[left - 1] ?? "")) break;
    left--;
  }
  // The narrowest change first.
  tries.sort((a, b) => a[1] - a[0] - (b[1] - b[0]));

  let reason = REFUSED;
  for (const [start, end] of tries) {
    // The marked source stands on its own: it is the selected words in any
    // reader of Markdown, not only where Med's marks hold it together.
    const alone = parseMarkdown(source.slice(start, end), { ...options, comments: true });
    if (flat(alone.blocks.map((block) => textOf(block.node)).join(" ")) !== wanted) continue;
    const edit = addComment(markdown, { from: offset + start, to: offset + end }, message);
    if (!edit.ok) {
      reason = edit.reason;
      continue;
    }
    // The page of the new file: the same words, and the mark on the selected ones.
    const after = blockText(edit.markdown, selected.start, options);
    if (
      after &&
      flat(after.text) === page.flat.trim() &&
      flat(markedText(after.node, edit.id)) === wanted
    )
      return given.includes("\r\n")
        ? { ...edit, markdown: edit.markdown.replace(/\n/g, "\r\n") }
        : edit;
  }
  return { ok: false, reason };
}
