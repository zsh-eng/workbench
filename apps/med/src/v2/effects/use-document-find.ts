import type { ReadingPosition, DocumentSearch } from "@/web/data/reading-position";
import {
  useState,
  useCallback,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

/**
 * Find in a page (`DocumentView`): paints the matches of a pattern on the
 * page with the CSS Custom Highlight API, which changes no element, and
 * counts the matches in the prose where it is drawn. The outside system is
 * the page's own elements and the shadow roots in which Pierre draws code.
 *
 * The prose of a page is all drawn, so its matches are counted here, and the
 * count is the same as what the reader sees. Code that is not drawn and the
 * words of a closed thread are counted from their text
 * (`behaviors/document-find.ts`); here they are only painted, when they show.
 */

/** A line of the file after a change, or of the file before it. */
type DiffSide = "new" | "old";

/** The names of the two highlights: every match, and the one that the reader is on. */
export const FIND_MATCH = "med-v2-find";
export const FIND_CURRENT = "med-v2-find-on";

/** The match that the reader is on: the `nth` one of its place, from 0. */
export type FindTarget =
  | { kind: "prose"; row: number; nth: number }
  | { kind: "code"; row: number; path: string; side: DiffSide; line: number; nth: number }
  | { kind: "thread"; id: string; nth: number };

/** The counts of the prose's matches, by row, for one pattern and one text of the page. */
export interface ProseMatches {
  of: unknown;
  rows: readonly number[];
}

/** The most matches that are painted: a pattern as `e` is on every line. All are counted. */
const MOST = 2000;
/** How long the page waits for a match's code to be drawn, to go to it. */
const WAIT = 4000;
/**
 * Not words of the page: a control, a formula's source for a screen reader,
 * a drawing. A link to a note or to a file is a button, and its words are words.
 */
const SKIP =
  "[data-md-skip], .katex-mathml, svg, button:not([data-md-wiki], [data-md-file], [data-slot='thread-file'], [data-slot='tool-summary']), input, script, style";
/** Elements whose words are apart: a match is in one of them. */
const BLOCK =
  "p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, dt, dd, summary, figcaption, div";

interface Found {
  /** The first matches, at most as many as were asked for. */
  ranges: Range[];
  /** How many matches there are. */
  count: number;
  /** The match that was asked for by its number. */
  at: Range | undefined;
}

/**
 * The matches of the pattern in the words of `root`: ranges for the first
 * `most`, the count of all, and the range of the match number `also`.
 */
function matchesIn(root: Element, pattern: RegExp, most: number, also = -1): Found {
  const found: Found = { ranges: [], count: 0, at: undefined };
  // The text of one block, and where each of its text nodes starts in it.
  let nodes: { node: Text; start: number }[] = [];
  let text = "";
  let block: Element | null = null;
  const read = () => {
    let from = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (end === start) continue;
      const asked = found.count === also;
      found.count++;
      if (!asked && found.ranges.length >= most) continue;
      while (from + 1 < nodes.length && nodes[from + 1]!.start <= start) from++;
      let last = from;
      while (last + 1 < nodes.length && nodes[last + 1]!.start < end) last++;
      const first = nodes[from]!;
      const final = nodes[last]!;
      const range = root.ownerDocument.createRange();
      range.setStart(first.node, Math.min(first.node.length, start - first.start));
      range.setEnd(final.node, Math.min(final.node.length, end - final.start));
      if (found.ranges.length < most) found.ranges.push(range);
      if (asked) found.at = range;
    }
  };
  // The words before and after a line break, or a part that is left out, are not one text.
  let cut = false;
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
  );
  while (walker.nextNode()) {
    if (!(walker.currentNode instanceof Text)) {
      if ((walker.currentNode as Element).localName === "br") cut = true;
      continue;
    }
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (!node.length || !parent) continue;
    // A closed thread is a button, and its words are words: only what is
    // inside `root` is left out.
    const left = parent.closest(SKIP);
    if (left && root.contains(left)) {
      cut = true;
      continue;
    }
    // A match is in one block: the words of two blocks are not one text.
    const within = parent.closest(BLOCK);
    if (nodes.length > 0 && (cut || within !== block)) {
      read();
      nodes = [];
      text = "";
    }
    cut = false;
    block = within;
    nodes.push({ node, start: text.length });
    // The end of a line of the file's text shows as a space, but not in code.
    text += parent.closest("pre") ? node.data : node.data.replace(/\n/g, " ");
  }
  read();
  return found;
}

/** The row of a line on the first paint or in Pierre’s shadow root. */
function lineRow(root: ShadowRoot | Element, side: DiffSide, line: number): Element | null {
  for (const row of root.querySelectorAll<HTMLElement>(
    `[data-line="${line}"], [data-plain-line="${line}"]`,
  )) {
    const removed = row.dataset.lineType === "change-deletion";
    if (removed === (side === "old")) return row;
  }
  return null;
}

/**
 * Moves the page, and a wide line of code, so that the range is in view.
 * False when the range is not drawn: it has no box.
 */
function bring(view: HTMLElement, range: Range): boolean {
  const box = range.getBoundingClientRect();
  if (!box.width && !box.height) return false;
  const pane = view.getBoundingClientRect();
  if (box.top < pane.top + 64 || box.bottom > pane.bottom - 40)
    view.scrollTop += box.top - pane.top - view.clientHeight * 0.35;
  // A long line of code scrolls in its own box.
  const start = range.startContainer.parentElement;
  const code = start?.closest<HTMLElement>("[data-code]");
  if (!code) return true;
  const frame = code.getBoundingClientRect();
  const now = range.getBoundingClientRect();
  if (now.right > frame.right - 24 || now.left < frame.left + 48)
    code.scrollLeft += now.left - frame.left - frame.width * 0.4;
  return true;
}

interface Painted {
  /** How many matches the prose of each row has. */
  rows: number[];
  all: Range[];
  current: Range | undefined;
}

/** The matches that the page shows now. Changes nothing. */
function matchesOf(view: HTMLElement, pattern: RegExp, target: FindTarget | undefined): Painted {
  const all: Range[] = [];
  const rows: number[] = [];
  let current: Range | undefined;
  const threads = (within: ParentNode) => {
    for (const thread of within.querySelectorAll<HTMLElement>("[data-comment-thread]")) {
      const aimed = target?.kind === "thread" && thread.dataset.commentThread === target.id;
      // A thread's words: its quote and its messages, not a name or a time.
      const own: Range[] = [];
      for (const words of thread.querySelectorAll("[data-find-words]"))
        own.push(
          ...matchesIn(words, pattern, aimed ? Infinity : MOST - all.length - own.length).ranges,
        );
      // The thread's text has Markdown that the page does not show: the last one, at most.
      if (aimed) current ??= own[Math.min(target.nth, own.length - 1)];
      all.push(...own.slice(0, Math.max(0, MOST - all.length)));
    }
  };
  view.querySelectorAll<HTMLElement>("[data-md-row]").forEach((row, index) => {
    const prose = row.querySelector<HTMLElement>(":scope > [data-md-start]");
    const aimed = target?.kind === "prose" && target.row === index;
    const found = prose
      ? matchesIn(prose, pattern, MOST - all.length, aimed ? target.nth : -1)
      : undefined;
    rows[index] = found?.count ?? 0;
    if (found) all.push(...found.ranges);
    if (aimed) current = found?.at;
    for (const file of row.querySelectorAll<HTMLElement>("[data-diff-file]")) {
      const root =
        file.querySelector('[data-slot="plain-diff"]') ??
        file.querySelector("diffs-container")?.shadowRoot;
      if (!root) continue;
      for (const line of root.querySelectorAll("[data-line], [data-plain-line]")) {
        if (all.length >= MOST) break;
        all.push(...matchesIn(line, pattern, MOST - all.length).ranges);
      }
      if (
        target?.kind === "code" &&
        target.row === index &&
        target.path === file.dataset.diffFile
      ) {
        const line = lineRow(root, target.side, target.line);
        if (line) current = matchesIn(line, pattern, 0, target.nth).at;
      }
    }
    threads(row);
  });
  const detached = view.querySelector('[data-slot="document-detached"]');
  if (detached) threads(detached);
  return { rows, all, current };
}

/**
 * Takes a page's ranges out of a highlight and puts its new ones in. Two
 * pages on one screen have one highlight of a name: each changes only its own
 * ranges.
 */
function put(name: string, before: readonly Range[], now: readonly Range[], priority: number) {
  let highlight = CSS.highlights.get(name);
  if (!highlight) {
    if (now.length === 0) return;
    highlight = new Highlight();
    highlight.priority = priority;
    CSS.highlights.set(name, highlight);
  }
  for (const range of before) highlight.delete(range);
  for (const range of now) highlight.add(range);
  if (highlight.size === 0) CSS.highlights.delete(name);
}

interface Mine {
  all: readonly Range[];
  current: readonly Range[];
}
/** A conversation shares the page's highlight but owns just its current
 * match. Cleaning it up must leave other panes' ranges alone. */
export function currentTextMatch(root: Element, pattern: RegExp) {
  return matchesIn(root, pattern, 0, 0).at;
}

export function highlightTextMatch(range: Range) {
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  put(FIND_CURRENT, [], [range], 1);
  return () => put(FIND_CURRENT, [range], [], 1);
}

const NOTHING: Mine = { all: [], current: [] };

/** No counts: the prose of no page. */
export const NO_PROSE: ProseMatches = { of: undefined, rows: [] };

/**
 * Paints the matches of `pattern` in the page that scrolls in `scrollerRef`.
 *
 * `of` names the pattern and what the page draws (its text, its open
 * thread): the matches are painted again when it changes, and the prose's
 * counts that `onProse` gets (a state's setter) carry it. Give the same
 * `pattern` and `target` objects while they say the same. `go` changes when
 * the reader moves to a match: the page then moves to `target`, also when
 * its code is drawn a moment later. A new text of the page alone moves
 * nothing, and it ends a move that the page has not made yet: the page goes
 * to a match only when the reader asks.
 *
 * The function that the hook gives is for a part of the page that draws
 * after React's commit (a diff): call it when the part has drawn.
 */
export function useDocumentFind(
  scrollerRef: RefObject<HTMLElement | null>,
  pattern: RegExp | null,
  of: unknown,
  target: FindTarget | undefined,
  go: number,
  onProse: Dispatch<SetStateAction<ProseMatches>>,
) {
  // The ranges that this page has in the two highlights.
  const mine = useRef(NOTHING);
  // The reader's last move: what the page drew when they asked, when, and if the page has gone.
  const move = useRef({ go, of, at: 0, done: true });
  const latest = useRef({ pattern, of, target, go });

  const run = useCallback(() => {
    const view = scrollerRef.current;
    const now = latest.current;
    if (!view || typeof Highlight === "undefined" || !CSS.highlights) return;
    const before = mine.current;
    if (!now.pattern) {
      put(FIND_MATCH, before.all, [], 0);
      put(FIND_CURRENT, before.current, [], 1);
      mine.current = NOTHING;
      move.current.done = true;
      return;
    }
    const painted = matchesOf(view, now.pattern, now.target);
    const current = painted.current ? [painted.current] : [];
    put(FIND_MATCH, before.all, painted.all, 0);
    put(FIND_CURRENT, before.current, current, 1);
    mine.current = { all: painted.all, current };
    onProse((given) =>
      given.of === now.of && given.rows.join() === painted.rows.join()
        ? given
        : { of: now.of, rows: painted.rows },
    );
    const asked = move.current;
    if (asked.done || !painted.current) return;
    // Code that draws late does not take the reader from where they went meanwhile.
    if (performance.now() - asked.at > WAIT || bring(view, painted.current)) asked.done = true;
  }, [scrollerRef, onProse]);

  // Before the browser paints: the reader sees no frame without the highlights.
  useLayoutEffect(() => {
    if (move.current.go !== go) move.current = { go, of, at: performance.now(), done: false };
    else if (move.current.of !== of) move.current.done = true;
    latest.current = { pattern, of, target, go };
    run();
  }, [pattern, of, target, go, run]);
  useLayoutEffect(
    () => () => {
      if (typeof Highlight === "undefined" || !CSS.highlights) return;
      put(FIND_MATCH, mine.current.all, [], 0);
      put(FIND_CURRENT, mine.current.current, [], 1);
      mine.current = NOTHING;
    },
    [],
  );

  // The page's own elements change with find open (a code block gets its
  // colours, a thread opens): the matches are painted again, once for a
  // batch of changes. Painting changes no element, so this does not loop.
  const finds = pattern !== null;
  useLayoutEffect(() => {
    const view = scrollerRef.current;
    if (!view || !finds) return;
    let asked = false;
    const observer = new MutationObserver(() => {
      if (asked) return;
      asked = true;
      queueMicrotask(() => {
        asked = false;
        run();
      });
    });
    observer.observe(view, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [scrollerRef, finds, run]);

  return run;
}

export function useDocumentSearch(place?: ReadingPosition) {
  const [find, setFind] = useState<DocumentSearch>(() =>
    place?.search
      ? { ...place.search, asked: 0, go: 0 }
      : { open: false, query: "", options: {}, from: 0, go: 0, asked: 0 },
  );
  useLayoutEffect(() => {
    place?.rememberSearch(find);
  }, [place, find]);
  return [find, setFind] as const;
}
