/**
 * Comments that live in a Markdown file.
 *
 * The words that a comment is about carry a mark: brackets around them and a
 * short id after, `[the words][^c1]`. A comment on a whole block, as a code
 * block or a diff, is the id alone after the block. The thread is a footnote
 * definition, by convention at the end of the file:
 *
 *     [^c1]: **You** · 6 Dec 09:14
 *         Does an agent keep the mark?
 *
 *         **Claude** · 6 Dec 09:20
 *         It does.
 *
 *     [^c2]: resolved · src/store.ts:45 · **You** · 6 Dec 10:05
 *         > await rename(draft, file);
 *
 *         Is the rename one step?
 *
 * `src/store.ts:45` is line 45 of the file after the change, `:45-48` is
 * lines 45 to 48, and `:45 (old)` is a line that the change removed.
 *
 * Any Markdown renderer shows the brackets and a footnote. An agent reads,
 * answers and resolves a thread with a plain edit, and the mark moves with
 * its words. Every function here is text to text.
 */

export interface CommentMessage {
  author: string;
  /** When, as the file says it. */
  at: string;
  /** Markdown. */
  body: string;
}

/** The line of code that a thread is about, in a review. */
export interface CommentAnchor {
  path: string;
  line: number;
  endLine?: number;
  /** The line is of the file before the change: a line that the change removed. */
  side?: "old";
}

export interface CommentThread {
  id: string;
  resolved: boolean;
  anchor?: CommentAnchor;
  /** The code that the anchor's lines held when the comment was written. */
  quote?: string;
  messages: CommentMessage[];
  /**
   * Where the text has the mark: around `words`, after a block, or nowhere
   * (`detached`: the words went away and the thread stayed).
   */
  place: "words" | "block" | "detached";
  /** The marked words, as source. */
  words?: string;
}

export interface CommentedMarkdown {
  /**
   * The text to draw. Each mark is private characters that pass through the
   * parser as words (`MARK`), and each thread is blank lines, so that every
   * other line keeps its number.
   */
  body: string;
  threads: CommentThread[];
}

/**
 * The private characters of a mark in `body`: `open`, the id, `named`, the
 * words, `close`; and `point`, the id, `named`. A space follows `named` and
 * comes before `close`, so that emphasis or a bare link at an edge of the
 * words reads as it does beside a bracket. Classic Med's wiki step has
 * U+E000 for itself.
 */
export const MARK = { open: "\uE010", named: "\uE011", close: "\uE012", point: "\uE013" } as const;

const DEFINITION = /^\[\^(c[1-9]\d*)\]:[ \t]?(.*)$/;
const REFERENCE = /\[\^(c[1-9]\d*)\]/g;
const MESSAGE = /^\*\*(.+?)\*\*(?: · (.*))?$/;
const ANCHOR = /^(.+):(\d+)(?:-(\d+))?(\s*\(old\))?$/i;
// A fence, as classic Med finds it (`web/markdown/render.worker.ts`): the
// words after backticks hold no backtick, so "```js``` is inline" opens none.
const FENCE_OPEN = /^(?:[ \t]*(?:>|[-*+]|\d+[.)])[ \t]*)*[ \t]*(?:(`{3,})(?!.*`)|(~{3,}))/;
const FENCE_CLOSE = /^(?:[ \t]*>[ \t]?)*[ \t]*(`{3,}|~{3,})[ \t]*$/;

/** The text with `\n` line ends, and the way back to the ends that it had. */
function lineEnds(markdown: string) {
  const crlf = markdown.includes("\r\n");
  return {
    text: crlf ? markdown.replace(/\r\n/g, "\n") : markdown,
    restore: (text: string) => (crlf ? text.replace(/\n/g, "\r\n") : text),
    /** An offset in the given text as an offset in `text`. */
    offset: (at: number) => (crlf ? at - (markdown.slice(0, at).match(/\r\n/g)?.length ?? 0) : at),
  };
}

interface Definition {
  id: string;
  /** Its first line and the line after its last, from 0. */
  from: number;
  to: number;
  /** Its text without the label and the indent. */
  content: string[];
}

interface Mark {
  id: string;
  /** The reference `[^id]`, as offsets in the text. */
  reference: [number, number];
  /** The brackets of the words, when the mark has words. */
  open?: number;
  close?: number;
}

interface Scan {
  lines: string[];
  /** The offset of each line's first character. */
  starts: number[];
  definitions: Definition[];
  marks: Mark[];
  /** True for each character that is code or a thread: a mark cannot be there. */
  masked: Uint8Array;
}

/** Finds the threads and the marks of a text. Code holds neither. */
function scan(markdown: string): Scan {
  const lines = markdown.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const masked = new Uint8Array(markdown.length + 1);
  const mask = (from: number, to: number) => masked.fill(1, from, Math.min(to, masked.length));
  const definitions: Definition[] = [];

  let fence: string | undefined;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    const end = starts[at]! + line.length;
    if (fence) {
      mask(starts[at]!, end);
      const closing = FENCE_CLOSE.exec(line)?.[1];
      if (closing?.[0] === fence[0] && closing.length >= fence.length) fence = undefined;
      continue;
    }
    const opening = FENCE_OPEN.exec(line);
    if (opening) {
      fence = opening[1] ?? opening[2];
      mask(starts[at]!, end);
      continue;
    }
    const definition = DEFINITION.exec(line);
    if (!definition) continue;
    const content = [definition[2]!];
    let to = at + 1;
    // The thread goes on through indented lines and the blank lines between them.
    for (let next = at + 1; next < lines.length; next++) {
      const follow = lines[next]!;
      if (follow.trim() === "") continue;
      if (!/^(?: {4}|\t)/.test(follow)) break;
      while (to < next) {
        content.push("");
        to++;
      }
      content.push(follow.replace(/^(?: {4}|\t)/, ""));
      to = next + 1;
    }
    mask(starts[at]!, starts[to - 1]! + lines[to - 1]!.length);
    definitions.push({ id: definition[1]!, from: at, to, content });
    at = to - 1;
  }

  // Inline code, in each run of lines that is one paragraph.
  for (let at = 0; at < lines.length; at++) {
    if (masked[starts[at]!] || lines[at]!.trim() === "") continue;
    let last = at;
    while (last + 1 < lines.length && lines[last + 1]!.trim() !== "" && !masked[starts[last + 1]!])
      last++;
    const from = starts[at]!;
    const paragraph = markdown.slice(from, starts[last]! + lines[last]!.length);
    for (const span of paragraph.matchAll(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g))
      mask(from + span.index, from + span.index + span[0].length);
    at = last;
  }

  const known = new Set(definitions.map((definition) => definition.id));
  const marks: Mark[] = [];
  for (const reference of markdown.matchAll(REFERENCE)) {
    const from = reference.index;
    if (masked[from] || !known.has(reference[1]!) || markdown[from - 1] === "\\") continue;
    const mark: Mark = { id: reference[1]!, reference: [from, from + reference[0].length] };
    if (markdown[from - 1] === "]" && !masked[from - 1]) {
      // The bracket that opens the words: the one that this one closes.
      let depth = 0;
      for (let back = from - 1; back >= 0; back--) {
        const character = markdown[back]!;
        // A blank line ends the paragraph, and the words with it.
        if (character === "\n" && markdown[back - 1] === "\n") break;
        if (masked[back] || markdown[back - 1] === "\\") continue;
        if (character === "]") depth++;
        else if (character === "[" && --depth === 0) {
          // `[^c2]` before it is another mark's id, not the start of words.
          if (markdown[back + 1] !== "^") {
            mark.open = back;
            mark.close = from - 1;
          }
          break;
        }
      }
    }
    marks.push(mark);
  }
  return { lines, starts, definitions, marks, masked };
}

const trimBlank = (lines: string[]) => {
  let from = 0;
  let to = lines.length;
  while (from < to && lines[from]!.trim() === "") from++;
  while (to > from && lines[to - 1]!.trim() === "") to--;
  return lines.slice(from, to);
};

/** A thread from the text of its definition. */
function readThread({ id, content }: Definition): Omit<CommentThread, "place" | "words"> {
  const thread: Omit<CommentThread, "place" | "words"> = { id, resolved: false, messages: [] };
  const head = content[0]!.split(" · ");
  if (head[0]?.trim().toLowerCase() === "resolved") {
    thread.resolved = true;
    head.shift();
  }
  const anchor = head.length > 1 ? ANCHOR.exec(head[0]!.trim()) : null;
  if (anchor && !head[0]!.startsWith("**")) {
    thread.anchor = {
      path: anchor[1]!,
      line: Number(anchor[2]),
      ...(anchor[3] ? { endLine: Number(anchor[3]) } : {}),
      ...(anchor[4] ? { side: "old" as const } : {}),
    };
    head.shift();
  }
  const rest = [head.join(" · "), ...content.slice(1)];
  let message: { author: string; at: string; lines: string[] } | undefined;
  const close = () => {
    if (!message) return;
    const body = trimBlank(message.lines).join("\n");
    // A thread can start with words and no name. Nothing at all is no message.
    if (message.author || message.at || body)
      thread.messages.push({ author: message.author, at: message.at, body });
  };
  const quote: string[] = [];
  let quoting = Boolean(thread.anchor);
  for (const [at, line] of rest.entries()) {
    const header = at === 0 || rest[at - 1]!.trim() === "" ? MESSAGE.exec(line.trim()) : null;
    if (header) {
      close();
      message = { author: header[1]!, at: header[2] ?? "", lines: [] };
      continue;
    }
    // The quoted code follows the first line of an anchored thread.
    if (quoting && thread.messages.length === 0 && message && message.lines.length === 0) {
      if (line.startsWith(">")) {
        quote.push(line.replace(/^> ?/, ""));
        continue;
      }
      if (line.trim() === "" && quote.length) {
        quoting = false;
        continue;
      }
      // A first message that starts with `>` and is not code (`writeThread`).
      if (quote.length === 0 && line.startsWith("\\>")) {
        quoting = false;
        message.lines.push(line.slice(1));
        continue;
      }
    }
    quoting = false;
    // Words before the first name are a message that names nobody.
    message ??= { author: "", at: "", lines: [] };
    message.lines.push(line.replace(/^\\(?=\*\*)/, ""));
  }
  close();
  if (quote.length) thread.quote = quote.join("\n");
  return thread;
}

/** The line of code that a thread is about, as its first line says it: `src/a.ts:42-44 (old)`. */
export const anchorText = (anchor: CommentAnchor) =>
  `${anchor.path}:${anchor.line}${anchor.endLine ? `-${anchor.endLine}` : ""}${anchor.side === "old" ? " (old)" : ""}`;

/** The lines of a thread's definition. */
export function writeThread(
  thread: Pick<CommentThread, "id" | "resolved" | "anchor" | "quote" | "messages">,
) {
  const name = (message: CommentMessage) =>
    `**${message.author}**${message.at ? ` · ${message.at}` : ""}`;
  // A line of a body that reads as a name would start a message: it keeps its stars as text.
  const body = (message: CommentMessage) =>
    message.body
      .split("\n")
      .map((line, at, all) =>
        (at === 0 || all[at - 1]!.trim() === "") && MESSAGE.test(line.trim()) ? `\\${line}` : line,
      );
  const [first, ...replies] = thread.messages;
  // After the first line of a thread on code, lines that start with `>` are
  // the code. A first message that starts so keeps its `>` as text.
  const unquote = (lines: string[]) =>
    thread.anchor && thread.quote === undefined && lines[0]?.startsWith(">")
      ? [`\\${lines[0]}`, ...lines.slice(1)]
      : lines;
  // A first message that names nobody starts on the thread's first line, as it was read.
  const named = first !== undefined && first.author !== "";
  const words = first ? (named ? unquote(body(first)) : body(first)) : [];
  const head = [
    ...(thread.resolved ? ["resolved"] : []),
    ...(thread.anchor ? [anchorText(thread.anchor)] : []),
    ...(named ? [name(first)] : words.length ? [words.shift()!] : []),
  ].join(" · ");
  const content: string[] = [];
  if (thread.anchor && thread.quote !== undefined)
    content.push(...thread.quote.split("\n").map((line) => `> ${line}`.trimEnd()), "");
  content.push(...words);
  for (const reply of replies) content.push("", name(reply), ...body(reply));
  return [
    `[^${thread.id}]: ${head}`.trimEnd(),
    ...content.map((line) => (line === "" ? "" : `    ${line}`)),
  ];
}

/** The threads of a file, and its text with each mark as private characters. */
export function readComments(given: string): CommentedMarkdown {
  const markdown = lineEnds(given).text;
  const { lines, starts, definitions, marks } = scan(markdown);
  const placed = new Map<string, Mark>();
  for (const mark of marks) if (!placed.has(mark.id)) placed.set(mark.id, mark);
  const threads = definitions
    .filter((definition, at) => definitions.findIndex((other) => other.id === definition.id) === at)
    .map((definition): CommentThread => {
      const mark = placed.get(definition.id);
      return {
        ...readThread(definition),
        place: !mark ? "detached" : mark.open === undefined ? "block" : "words",
        ...(mark?.open !== undefined ? { words: markdown.slice(mark.open + 1, mark.close) } : {}),
      };
    });

  // Every change is a replacement at an offset, made from the end of the text.
  const changes: [from: number, to: number, text: string][] = [];
  // A thread's id can be at two places, when an agent copies a sentence: both are drawn.
  for (const mark of marks) {
    const [from, to] = mark.reference;
    if (mark.open === undefined) changes.push([from, to, MARK.point + mark.id + MARK.named]);
    else
      changes.push(
        [mark.open, mark.open + 1, `${MARK.open}${mark.id}${MARK.named} `],
        [mark.close!, to, ` ${MARK.close}`],
      );
  }
  for (const definition of definitions)
    for (let at = definition.from; at < definition.to; at++)
      changes.push([starts[at]!, starts[at]! + lines[at]!.length, ""]);
  let body = markdown;
  for (const [from, to, text] of changes.sort((a, b) => b[0] - a[0]))
    body = body.slice(0, from) + text + body.slice(to);
  return { body, threads };
}

export type CommentEdit =
  | { ok: true; markdown: string; id: string }
  | { ok: false; reason: string };

/** An id above every id in the text, also one whose thread or words are gone. */
const nextId = (markdown: string) =>
  `c${Math.max(0, ...[...markdown.matchAll(REFERENCE)].map((reference) => Number(reference[1]!.slice(1)))) + 1}`;

/** The text with a new thread after its last line. The threads stay together at the end. */
function appendThread(markdown: string, lines: string[]) {
  const text = markdown.replace(/\n+$/, "");
  return `${text}${text ? "\n\n" : ""}${lines.join("\n")}\n`;
}

/**
 * A comment on words: `from` and `to` are the offsets of the words in the
 * text. The words must be in one paragraph and must not cut code, another
 * mark or a link in two. They can hold inline code whole.
 */
export function addComment(
  given: string,
  words: { from: number; to: number },
  message: CommentMessage,
): CommentEdit {
  const ends = lineEnds(given);
  const markdown = ends.text;
  const from = ends.offset(words.from);
  const to = ends.offset(words.to);
  const found = scan(markdown);
  const chosen = markdown.slice(from, to);
  if (from >= to || !chosen.trim()) return { ok: false, reason: "Select the words to comment on." };
  if (/\n[ \t]*\n/.test(chosen))
    return { ok: false, reason: "A comment's words are in one paragraph." };
  // An end of the words inside code, or a code block among them.
  if (
    (found.masked[from] && found.masked[from - 1]) ||
    (found.masked[to - 1] && found.masked[to]) ||
    /(?:^|\n) {0,3}(?:`{3,}|~{3,})/.test(chosen)
  )
    return { ok: false, reason: "A mark cannot be in code." };
  let depth = 0;
  for (let at = from; at < to; at++) {
    if (found.masked[at] || markdown[at - 1] === "\\") continue;
    if (markdown[at] === "[") depth++;
    else if (markdown[at] === "]" && --depth < 0) break;
  }
  if (depth !== 0) return { ok: false, reason: "The words cut a link or another comment in two." };
  // The words end before the id of a mark that they hold whole.
  let end = to;
  const trailing = /^\[\^c[1-9]\d*\]/.exec(markdown.slice(to));
  if (markdown[to - 1] === "]" && trailing) end = to + trailing[0].length;
  const id = nextId(markdown);
  const marked = `${markdown.slice(0, from)}[${markdown.slice(from, end)}][^${id}]${markdown.slice(end)}`;
  return {
    ok: true,
    id,
    markdown: ends.restore(
      appendThread(marked, writeThread({ id, resolved: false, messages: [message] })),
    ),
  };
}

/**
 * A comment on a block: its id goes in a paragraph after `line`, the block's
 * last line (from 1). In a review, `anchor` and `quote` say which line of the
 * block's code it is about.
 */
export function addBlockComment(
  given: string,
  line: number,
  message: CommentMessage,
  code?: { anchor: CommentAnchor; quote?: string },
): CommentEdit {
  const ends = lineEnds(given);
  const markdown = ends.text;
  const found = scan(markdown);
  if (line < 1 || line > found.lines.length) return { ok: false, reason: "No such line." };
  const id = nextId(markdown);
  const lines = [...found.lines];
  const ids = (text: string | undefined) =>
    text !== undefined && /^(?:\[\^c[1-9]\d*\] ?)+$/.test(text.trim());
  // The ids of a block's comments share one line, a paragraph of its own
  // after the block: a line that follows a table at once would be its row.
  const shared = ids(lines[line])
    ? line
    : lines[line]?.trim() === "" && ids(lines[line + 1])
      ? line + 1
      : -1;
  if (shared >= 0) lines[shared] = `${lines[shared]!.trimEnd()} [^${id}]`;
  else {
    const next = lines[line];
    lines.splice(
      line,
      0,
      "",
      `[^${id}]`,
      ...(next === undefined || next.trim() === "" ? [] : [""]),
    );
  }
  return {
    ok: true,
    id,
    markdown: ends.restore(
      appendThread(
        lines.join("\n"),
        writeThread({ id, resolved: false, messages: [message], ...code }),
      ),
    ),
  };
}

/** The text with one thread written again from `change`. Undefined: no such thread. */
function rewriteThread(
  given: string,
  id: string,
  change: (thread: ReturnType<typeof readThread>) => ReturnType<typeof readThread>,
): string | undefined {
  const ends = lineEnds(given);
  const found = scan(ends.text);
  const definition = found.definitions.find((candidate) => candidate.id === id);
  if (!definition) return undefined;
  const lines = [...found.lines];
  lines.splice(
    definition.from,
    definition.to - definition.from,
    ...writeThread(change(readThread(definition))),
  );
  return ends.restore(lines.join("\n"));
}

/** A reply at the end of a thread. A reply opens a resolved thread again. */
export function addReply(markdown: string, id: string, message: CommentMessage) {
  return rewriteThread(markdown, id, (thread) => ({
    ...thread,
    resolved: false,
    messages: [...thread.messages, message],
  }));
}

export function setResolved(markdown: string, id: string, resolved: boolean) {
  return rewriteThread(markdown, id, (thread) => ({ ...thread, resolved }));
}

/** The text without a thread and without its mark: the words stay. */
export function removeComment(given: string, id: string): string | undefined {
  const ends = lineEnds(given);
  const markdown = ends.text;
  const found = scan(markdown);
  const definition = found.definitions.find((candidate) => candidate.id === id);
  if (!definition) return undefined;
  const changes: [from: number, to: number, text: string][] = [];
  for (const mark of found.marks) {
    if (mark.id !== id) continue;
    const [from, to] = mark.reference;
    if (mark.open === undefined) {
      // An id that is alone on its line takes the line with it, and the
      // blank line that set it apart from its block.
      const line = found.starts.findLastIndex((start) => start <= from);
      const alone = found.lines[line]!.trim() === markdown.slice(from, to);
      const apart =
        line > 0 &&
        found.lines[line - 1]!.trim() === "" &&
        (found.lines[line + 1] ?? "").trim() === "";
      if (alone)
        changes.push([
          found.starts[apart ? line - 1 : line]!,
          found.starts[line]! + found.lines[line]!.length + 1,
          "",
        ]);
      else changes.push([from, markdown[to] === " " ? to + 1 : to, ""]);
    } else changes.push([mark.open, mark.open + 1, ""], [mark.close!, to, ""]);
  }
  // The thread, and the blank line before it.
  const first =
    definition.from > 0 && found.lines[definition.from - 1]!.trim() === ""
      ? definition.from - 1
      : definition.from;
  const last = definition.to - 1;
  changes.push([found.starts[first]!, found.starts[last]! + found.lines[last]!.length + 1, ""]);
  let text = markdown;
  for (const [from, to, replacement] of changes.sort((a, b) => b[0] - a[0]))
    text = text.slice(0, from) + replacement + text.slice(Math.min(to, text.length));
  return ends.restore(text);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The time of a message as the file holds it: `6 Dec 09:14`, the reader's clock. */
export const commentTime = (date: Date) =>
  `${date.getDate()} ${MONTHS[date.getMonth()]} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
