import {
  classesOf,
  endsMarkdownLine,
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
 * their Markdown. The parser gives no place in the file for a word, so this
 * asks the parser: it puts one character in the block's source, reads the
 * block again, and sees where the character is in the words. That finds the
 * places in the source that are just before the first selected word and just
 * after the last one.
 *
 * Then it adds the mark and reads the block once more. The edit stands only
 * if the block is the same but for the new mark, the mark is on the selected
 * words at the selected place, and it is not in code. So a selection that
 * Markdown cannot mark (half of a link, words in code) is refused, and the
 * file is never changed in another way.
 *
 * Each reading is of the one block and the definitions that it names, not of
 * the file.
 */

/** Where the reader's selection is: a block, by its lines, and the words. */
export interface SelectedWords {
  /** The block's first and last line in the file, from 1. */
  start: number;
  end: number;
  /** The selected words, as the page shows them. */
  words: string;
  /** How many times the same words start in the block before the selected ones. */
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

/**
 * How many times the selected words start in the block before the place of
 * the selection. `before` is the block's text up to the selection.
 */
export function earlierPlaces(before: string, words: string): number {
  const wanted = flat(words);
  if (!wanted) return 0;
  const all = flatten(before + words);
  const from = before.length + (words.length - words.trimStart().length);
  let count = 0;
  for (let index = 0; index < all.flat.length && all.at[index]! < from; index++)
    if (all.flat.startsWith(wanted, index)) count++;
  return count;
}

/** The elements whose words are one paragraph: a mark does not go from one to the next. */
const PARAGRAPH = /^(?:p|li|td|th|caption|h[1-6]|summary|dt|dd|pre)$/;
// In a shape: the start of a tag, the end of its properties, and its end.
const OPEN = "\u0001";
const SHUT = "\u0002";
const END = "\u0003";

/** A block as the page has it: its words, and all that it draws. */
interface View {
  /**
   * The words that a reader can select and that are in the source: not a
   * formula's TeX and not a diagram's source, which the page draws as
   * something else.
   */
  text: string;
  /** The paragraph of each character of `text`. */
  paragraph: number[];
  /** The elements, their properties and all their text. The marks of comments are not in it. */
  shape: string;
  /** The words of each comment, but for the comment `without`. */
  marked: Map<string, string>;
  /** Where the mark of `without` is in `text`, and if a part of it is in a code block. */
  mark?: { from: number; to: number; inCode: boolean };
}

function viewOf(source: string, options: MarkdownOptions, without?: string): View {
  const view: View = { text: "", paragraph: [], shape: "", marked: new Map() };
  let paragraphs = 0;
  const walk = (node: MarkdownNode, paragraph: number, inCode: boolean, drawn: boolean) => {
    if (node.type === "text") {
      view.shape += node.value;
      if (!drawn) return;
      for (let index = 0; index < node.value.length; index++) view.paragraph.push(paragraph);
      view.text += node.value;
      return;
    }
    if (node.type !== "element") return;
    const { tagName, properties } = node;
    const classes = classesOf(node);
    const comment = tagName === "mark" && properties.dataComment !== undefined;
    // The comments that these words are of: the mark's own, and those around it.
    const ids = comment
      ? [String(properties.dataComment), ...String(properties.dataWithin ?? "").split(" ")]
      : [];
    const isNew = without !== undefined && ids.includes(without);
    // A code block and a formula. Inline code among the words is words: the
    // file's own reading keeps a mark out of it.
    const code = inCode || tagName === "pre" || classes.includes("language-math");
    // A formula and a diagram are drawn from their source: the source is not words of the page.
    const words =
      drawn && !classes.includes("language-math") && !classes.includes("language-mermaid");
    const inside = PARAGRAPH.test(tagName) ? ++paragraphs : paragraph;
    if (comment) {
      // A mark is not a part of the shape: the words of each comment are.
      for (const id of ids)
        if (id && id !== without) view.marked.set(id, (view.marked.get(id) ?? "") + textOf(node));
      if (isNew) {
        view.mark ??= { from: view.text.length, to: view.text.length, inCode: false };
        view.mark.inCode ||= code;
      }
    } else {
      view.shape += OPEN + tagName;
      for (const [name, value] of Object.entries(properties))
        if (name !== "dataSourceLine" && name !== "dataSourceEnd")
          view.shape += ` ${name}=${JSON.stringify(value)}`;
      view.shape += SHUT;
    }
    for (const child of node.children) walk(child, inside, code, words);
    if (words && endsMarkdownLine(tagName)) {
      view.text += "\n";
      view.paragraph.push(inside);
    }
    if (isNew) view.mark!.to = view.text.length;
    if (!comment) view.shape += END;
  };
  for (const block of parseMarkdown(source, { ...options, comments: true }).blocks) {
    // The footnotes are not a part of the block: they are from the definitions.
    if (block.node.tagName === "section" && classesOf(block.node).includes("footnotes")) continue;
    walk(block.node, 0, false, true);
  }
  return view;
}

/**
 * The definitions that a block names (a footnote, a link by reference, a
 * comment's thread), from the other lines of the file. A block is read with
 * them, so it reads as it does in the file.
 */
function definitionsFor(lines: readonly string[], start: number, end: number, block: string) {
  const found: string[] = [];
  for (let at = 0; at < lines.length; at++) {
    if (at >= start - 1 && at < end) continue;
    const label = /^ {0,3}\[([^\]\n]+)\]:/.exec(lines[at]!)?.[1];
    if (label === undefined) continue;
    let last = at;
    // A definition goes on in the lines that are set in under it.
    for (let next = at + 1; next < lines.length; next++) {
      if (/^(?: {4}|\t)/.test(lines[next]!)) last = next;
      else if (lines[next]!.trim() !== "") break;
    }
    if (block.includes(`[${label}]`)) found.push(lines.slice(at, last + 1).join("\n"));
    at = last;
  }
  return found.length > 0 ? `\n\n${found.join("\n\n")}\n` : "\n";
}

/** True when each comment has the same words in both: no mark was cut, joined or lost. */
function sameMarks(now: Map<string, string>, before: Map<string, string>, without = "") {
  if (now.size !== before.size) return false;
  for (const [id, words] of before)
    if ((now.get(id) ?? "").replace(without, "") !== words) return false;
  return true;
}

const REFUSED = "A comment cannot be on these words. Select whole words of one paragraph.";
/**
 * Characters that no text has: one of them in the source shows where that
 * place is in the words. Markdown reads the stars of `**bold**` by what is
 * beside them, so there are two: one that it reads as a letter, and one that
 * it reads as punctuation (a three-em dash). A place that one of them breaks
 * the other one can find.
 */
const PROBES = ["\uE01F", "\u2E3B"];
/** The most readings of the block for one comment. */
const MOST = 2400;

export function commentOnSelection(
  given: string,
  selected: SelectedWords,
  message: CommentMessage,
  options: MarkdownOptions = {},
): CommentEdit {
  const markdown = given.replace(/\r\n?/g, "\n");
  const wanted = flat(selected.words);
  const lines = markdown.split("\n");
  const { start, end } = selected;
  if (
    !wanted ||
    !(start >= 1 && start <= end && end <= lines.length) ||
    PROBES.some((probe) => markdown.includes(probe))
  )
    return { ok: false, reason: REFUSED };
  const source = lines.slice(start - 1, end).join("\n");
  const offset = lines.slice(0, start - 1).join("\n").length + (start > 1 ? 1 : 0);
  const tail = definitionsFor(lines, start, end, source);
  const before = viewOf(source + tail, options);

  // The selected words in the block's words.
  const page = flatten(before.text);
  let found = -1;
  for (let count = 0; count <= selected.earlier; count++) {
    found = page.flat.indexOf(wanted, found + 1);
    if (found < 0) return { ok: false, reason: REFUSED };
  }
  const first = page.at[found]!;
  const last = page.at[found + wanted.length - 1]!;
  for (let index = first; index <= last; index++)
    if (before.paragraph[index] !== before.paragraph[first])
      return { ok: false, reason: "A comment's words are in one paragraph." };

  // Where a place of the source is in the words: the index of the character
  // that comes after it. A place inside Markdown's own characters (an
  // address, the stars of bold words) is at no index.
  let readings = 0;
  const places = new Map<number, number | undefined>();
  const placeOf = (at: number) => {
    if (places.has(at)) return places.get(at);
    let place: number | undefined;
    for (const probe of PROBES) {
      readings++;
      const view = viewOf(source.slice(0, at) + probe + source.slice(at) + tail, options);
      const index = view.text.indexOf(probe);
      if (
        index >= 0 &&
        view.text.replace(probe, "") === before.text &&
        view.shape.replace(probe, "") === before.shape &&
        sameMarks(view.marked, before.marked, probe)
      ) {
        place = index;
        break;
      }
    }
    places.set(at, place);
    return place;
  };
  // The places of the source that are just before the character at `index`.
  // A later place of the source is not earlier in the words, so half of the
  // source is left out at each step; then the places near it are read.
  const placesBefore = (index: number) => {
    let low = 0;
    let high = source.length;
    while (low < high && readings < MOST) {
      const middle = (low + high) >> 1;
      let at = middle;
      let place: number | undefined;
      while (at < high && (place = placeOf(at)) === undefined && readings < MOST) at++;
      if (place === undefined || place >= index) high = middle;
      else low = at + 1;
    }
    const all: number[] = [];
    // Markdown's own characters are between two such places: a link's address, a mark's id.
    for (let at = low, none = 0; at <= source.length && none < 400 && readings < MOST; at++) {
      const place = placeOf(at);
      if (place === undefined) none++;
      else if (place > index) break;
      else {
        none = 0;
        if (place === index) all.push(at);
      }
    }
    return all;
  };
  const froms = placesBefore(first);
  const tos = placesBefore(last + 1);

  // The narrowest mark first: inside bold words before around them.
  const tries = froms
    .flatMap((from) => tos.filter((to) => to > from).map((to) => [from, to] as const))
    .sort((a, b) => a[1] - a[0] - (b[1] - b[0]))
    .slice(0, 32);

  let reason = REFUSED;
  for (const [from, to] of tries) {
    // The marked source stands on its own: it is the selected words in any
    // reader of Markdown, not only where Med's marks hold it together.
    if (flat(viewOf(source.slice(from, to) + tail, options).text) !== wanted) continue;
    const edit = addComment(markdown, { from: offset + from, to: offset + to }, message);
    if (!edit.ok) {
      reason = edit.reason;
      continue;
    }
    // The block of the new file: the same block, and the mark on the selected words.
    const next = edit.markdown.split("\n");
    const block = next.slice(start - 1, end).join("\n");
    const after = viewOf(block + definitionsFor(next, start, end, block), options, edit.id);
    if (after.mark?.inCode) {
      reason = "A mark cannot be in code.";
      continue;
    }
    if (
      after.shape === before.shape &&
      after.text === before.text &&
      sameMarks(after.marked, before.marked) &&
      after.mark?.from === first &&
      after.mark.to === last + 1
    )
      return given.includes("\r\n")
        ? { ...edit, markdown: edit.markdown.replace(/\n/g, "\r\n") }
        : edit;
  }
  return { ok: false, reason };
}
