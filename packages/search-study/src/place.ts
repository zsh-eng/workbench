import type { StudyDocument } from "./Find";

/** Captured once, before the search controls change the viewport. In the
 * paginated app these two coordinates come from its page layout instead. */
export type Place = { chapter: number; last: number; end: number; top: number };

export function capture(root: HTMLElement): Place {
  const rows = [...root.querySelectorAll("article p")];
  const { top, bottom } = root.getBoundingClientRect();
  const first = rows.findIndex((row) => row.getBoundingClientRect().bottom > top + 2);
  const chapter = first < 0 ? rows.length - 1 : first;
  let last = chapter,
    end = 0;
  for (let i = chapter; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.getBoundingClientRect().top >= bottom - 2) break;
    // The idle page contains plain paragraphs. Only include fully visible
    // lines in the last paragraph. Keep the offsets in original UTF-16.
    const node = row.firstChild;
    if (!(node instanceof Text)) break;
    let lo = 0,
      hi = node.length;
    const range = document.createRange();
    range.setStart(node, 0);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      range.setEnd(node, mid);
      if (range.getBoundingClientRect().bottom <= bottom - 2) lo = mid;
      else hi = mid - 1;
    }
    if (lo) {
      last = i;
      end = lo === node.length ? lo : node.data.slice(0, lo).replace(/\S+$/u, "").length;
    }
    if (lo < node.length) break;
  }
  return { chapter, last, end, top: root.scrollTop };
}

export function limitReading(
  doc: StudyDocument,
  place: Place,
  onlyChapter: boolean,
  safe: boolean,
) {
  if (!onlyChapter && !safe) return { doc, window: undefined };
  const ps = doc.passages;
  let first = 0,
    last = ps.length - 1;
  if (onlyChapter) {
    const id = ps[place.chapter]!.sectionId;
    first = last = place.chapter;
    while (first > 0 && ps[first - 1]!.sectionId === id) first--;
    while (last + 1 < ps.length && ps[last + 1]!.sectionId === id) last++;
  }
  if (safe) last = Math.min(last, place.last);
  // A library hit can be entirely ahead of the saved reading position.
  if (last < first || (safe && last === first && last === place.last && !place.end)) {
    return {
      doc: { ...doc, passages: [] },
      window: { first: ps[first]!.id, last: ps[first]!.id, end: 0 },
    };
  }
  const edge = ps[last]!;
  const end = safe && last === place.last ? place.end : edge.text.length;
  const passages = ps.slice(first, last + 1);
  passages[passages.length - 1] = { ...edge, text: edge.text.slice(0, end) };
  return { doc: { ...doc, passages }, window: { first: ps[first]!.id, last: edge.id, end } };
}
