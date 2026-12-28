import {
  useLayoutEffect,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";

/*
 * The finishing touches a page of text gets once it is set, as attributes on
 * its own elements (the text itself never changes, so passages keep their
 * places):
 *
 * - `data-drop` on a feature's first paragraph, for its drop cap;
 * - `data-end` on the last paragraph, for the end mark;
 * - `data-figure` on a paragraph or picture that is only an image, so it can
 *   reach past the measure, and its caption stays quiet;
 *
 * and the footnotes, for the margin (Margin.tsx). Defuddle sets every
 * article's footnotes alike: a mark `sup#fnref:N` in the text, and an item
 * `li#fn:N` in `#footnotes` at the end, with a ↩ back to the mark.
 */

export type Footnote = {
  /** The note's id in the text, such as `fn:1`. */
  id: string;
  /** Its number, as the mark shows it. */
  label: string;
  /** The mark in the text, which the note sits beside. */
  mark: HTMLElement;
  /** The note's content, without its ↩. */
  html: string;
};

/** Containers whose paragraphs are not the text's own. */
const ASIDE = "li, blockquote, figure, table, aside, #footnotes, .footnotes";

export function useTypeset(
  prose: RefObject<HTMLElement | null>,
  html: string | undefined,
  feature: boolean,
) {
  const [footnotes, setFootnotes] = useState<Footnote[]>([]);
  useLayoutEffect(() => {
    const root = prose.current;
    if (!root || html === undefined) {
      setFootnotes([]);
      return;
    }
    markFigures(root);
    const blocks = topBlocks(root);
    const first = blocks.find((block) => block.tagName === "P");
    if (feature && first && dropsCap(first)) first.dataset.drop = "";
    const last = blocks.at(-1);
    if (last?.tagName === "P" && !("figure" in last.dataset))
      last.dataset.end = "";
    setFootnotes(notes(root));
  }, [prose, html, feature]);
  return footnotes;
}

/** The text's own blocks, in order, without those inside quotes, lists or the footnotes. */
function topBlocks(root: HTMLElement) {
  return [
    ...root.querySelectorAll<HTMLElement>(
      "p, ul, ol, pre, blockquote, figure, table, h2, h3, h4, h5, h6, [data-figure]",
    ),
  ].filter(
    (block) =>
      !block.parentElement?.closest(ASIDE) &&
      !block.closest("#footnotes, .footnotes") &&
      block.id !== "footnotes",
  );
}

/** Paragraphs and pictures that hold one image and no words. */
export function markFigures(root: HTMLElement) {
  for (const block of figures(root)) block.dataset.figure = "";
}

function figures(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>("p, picture, figure")].filter(
    (block) => {
      if (block.parentElement?.closest("li, table, blockquote, figure, p"))
        return false;
      const images = block.querySelectorAll("img, video, svg");
      if (images.length !== 1) return false;
      if (block.tagName === "FIGURE") return true;
      return !(block.textContent ?? "").trim();
    },
  );
}

/**
 * A paragraph of three lines or more, for a three-line initial, that starts
 * with a letter in the text's own type: not code, a footnote's mark or a
 * picture.
 */
function dropsCap(paragraph: HTMLElement) {
  const text = (paragraph.textContent ?? "").trim();
  if (text.length < 120 || !/^["“‘'(]?\p{L}/u.test(text)) return false;
  const leading = parseFloat(getComputedStyle(paragraph).lineHeight);
  if (!(paragraph.offsetHeight >= leading * 2.9)) return false;
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent?.trim()) node = walker.nextNode();
  return !node?.parentElement?.closest("code, kbd, pre, sup, sub, img");
}

/** Each footnote whose mark is in the text, in the text's order. */
function notes(root: HTMLElement): Footnote[] {
  const found: Footnote[] = [];
  for (const mark of root.querySelectorAll<HTMLElement>('sup[id^="fnref:"]')) {
    const id = `fn:${mark.id.slice("fnref:".length)}`;
    if (found.some((note) => note.id === id)) continue;
    const item = root.querySelector<HTMLElement>(`li[id="${CSS.escape(id)}"]`);
    if (!item) continue;
    const copy = item.cloneNode(true) as HTMLElement;
    for (const back of copy.querySelectorAll(
      'a[href*="#fnref"], a.footnote-backref, a[title="return to article"]',
    ))
      back.remove();
    const html = copy.innerHTML.trim();
    if (!html) continue;
    found.push({
      id,
      label: (mark.textContent ?? "").trim() || String(found.length + 1),
      mark,
      html,
    });
  }
  return found;
}

/** Whether every note in the text's footnotes has a mark the margin shows. */
export function allInMargin(root: HTMLElement, footnotes: Footnote[]) {
  const items = root.querySelectorAll('#footnotes li[id^="fn:"]');
  return (
    items.length > 0 &&
    [...items].every((item) => footnotes.some((note) => note.id === item.id))
  );
}

/**
 * A footnote's mark goes to its note, and the note's ↩ back to the mark,
 * here rather than on the publisher's page: in the margin, the note there
 * answers (Margin.tsx); otherwise the page scrolls to it.
 */
export function followFootnote(event: MouseEvent<HTMLElement>) {
  const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
  const hash = link && /#(fn(?:ref)?:[^#]+)$/.exec(link.href)?.[1];
  if (!link || !hash) return;
  const target = event.currentTarget.querySelector<HTMLElement>(
    `[id="${CSS.escape(decodeURIComponent(hash))}"]`,
  );
  if (!target) return;
  event.preventDefault();
  const note = hash.startsWith("fn:")
    ? document.querySelector<HTMLElement>(
        `.sidenote[data-id="${CSS.escape(decodeURIComponent(hash))}"]`,
      )
    : null;
  if (note) {
    note.dataset.flash = "";
    setTimeout(() => delete note.dataset.flash, 1400);
    return;
  }
  target.scrollIntoView({ behavior: "smooth", block: "center" });
}
