import { diffArrays } from "diff";

// Coordinates refer to the last text seen by both writers. Refuse costly or
// ambiguous edits rather than guessing at the identity of repeated lines.
type Hunk = { from: number; to: number; text: string };
function split(text: string) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}
function diff(base: string[], next: string[]) {
  const parts = diffArrays(base, next, { maxEditLength: 512 });
  if (!parts) return;
  const result: Hunk[] = [];
  let offset = 0,
    active: Hunk | undefined;
  for (const part of parts) {
    const value = part.value.join("");
    if (part.added || part.removed) {
      if (!active) {
        active = { from: offset, to: offset, text: "" };
        result.push(active);
      }
      if (part.added) active.text += value;
      else active.to += value.length;
    } else active = undefined;
    if (!part.added) offset += value.length;
  }
  return result;
}

// The same deletion can appear on either side of a repeated line.
// Only auto-merge when matching from both ends gives identical spans.
function hunks(base: string, next: string) {
  const a = split(base),
    b = split(next);
  const forward = diff(a, b);
  if (!forward) return;
  const backward = diff(a.reverse(), b.reverse())?.reverse();
  if (!backward || backward.length !== forward.length) return;
  if (
    forward.some(
      ({ from, to }, i) =>
        from !== base.length - backward[i].to || to !== base.length - backward[i].from,
    )
  )
    return;
  return forward;
}

export function mergeFolderText(base: string, mine: string, disk: string): string | undefined {
  if (mine === disk || disk === base) return mine;
  if (mine === base) return disk;
  if (Math.max(base.length, mine.length, disk.length) > 1024 * 1024) return;
  const left = hunks(base, mine),
    right = hunks(base, disk);
  if (!left || !right) return;
  const edits = [...left, ...right].sort((a, b) => a.from - b.from || a.to - b.to);
  let previous: Hunk | undefined,
    offset = 0,
    out = "";
  for (const edit of edits) {
    if (previous) {
      if (previous.from === edit.from && previous.to === edit.to && previous.text === edit.text)
        continue;
      if (edit.from < previous.to || edit.from === previous.from) return;
    }
    out += base.slice(offset, edit.from) + edit.text;
    offset = edit.to;
    previous = edit;
  }
  return out + base.slice(offset);
}
