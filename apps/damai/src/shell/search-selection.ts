import type { SearchHit } from "../search/types";

// Compare the visible words around a queued selection. An edit higher up
// may move the entire line, but the same word in new prose isn't the pick.
function context(hit: SearchHit) {
  const { snippet, highlights } = hit;
  const mark = highlights[0];
  if (!mark) return snippet;
  const before = snippet
    .slice(Math.max(0, mark.from - 42), mark.from)
    .split(/[\r\n]/)
    .pop();
  const after = snippet.slice(mark.to, mark.to + 60).split(/[\r\n]/, 1)[0];
  return [before, snippet.slice(mark.from, mark.to), after].join("\n");
}

export function sameSearchTarget(before?: SearchHit, after?: SearchHit) {
  if (!before || !after) return before === after;
  if (before.id !== after.id) return false;
  if (before.to <= before.from) return after.to <= after.from;
  return after.to > after.from && context(before) === context(after);
}

// A wheel gesture can hide the keyboard selection. Reveal the row on the
// first Enter. Direct clicks already name a visible target.
export function selectionVisible(list: HTMLElement | null, pinned = false) {
  const item = list?.querySelector<HTMLElement>("[aria-selected=true]");
  if (!list || !item) return false;
  const view = list.getBoundingClientRect();
  const top = pinned ? list.firstElementChild!.getBoundingClientRect().bottom : view.top;
  const row = item.getBoundingClientRect();
  const visible = Math.min(row.bottom, view.bottom) - Math.max(row.top, top);
  // Allow fractional scroll positions and rows taller than the viewport.
  if (visible + 1 >= Math.min(row.height, Math.max(1, view.bottom - top - 12))) return true;
  item.scrollIntoView({ block: "nearest" });
  return false;
}
