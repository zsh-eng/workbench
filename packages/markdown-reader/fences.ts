const FENCE_OPEN = /^(?:[ \t]*(?:>|[-*+]|\d+[.)])[ \t]*)*[ \t]*(?:(`{3,})(?!.*`)|(~{3,}))/;
const FENCE_CLOSE = /^(?:[ \t]*>[ \t]?)*[ \t]*(`{3,}|~{3,})[ \t]*$/;

/** True when a fenced code block at `position` has no closing fence line yet
 * and nothing follows it (so an implicit blockquote close is not streaming). */
export function isUnclosedFence(
  lines: readonly string[],
  position?: { start?: { line?: number }; end?: { line?: number } },
): boolean {
  const start = position?.start?.line;
  const end = position?.end?.line;
  if (!start || !end) return false;
  const match = FENCE_OPEN.exec(lines[start - 1] ?? "");
  const open = match?.[1] ?? match?.[2];
  if (!open) return false;
  for (let i = end; i < lines.length; i++) {
    if (lines[i]?.trim()) return false;
  }
  if (end <= start) return true;
  const close = FENCE_CLOSE.exec(lines[end - 1] ?? "")?.[1];
  return !(close && close[0] === open[0] && close.length >= open.length);
}
