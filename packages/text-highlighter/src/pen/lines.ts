/**
 * A highlight as the pen sees it: where its text is on screen and its ink.
 * Where it is in a book or an article is the app's own business, so a
 * highlight can come from `<mark>`s (`mark.getClientRects()`) or from a
 * Range (`range.getClientRects()`) alike.
 */
export interface PenHighlight {
  /** Its strokes are kept by it. Entries with the same id are one highlight. */
  id: string;
  /** The ink of a highlight: any CSS colour. */
  colour: string;
  /** The ink of an underline or strike, a narrower band; `colour` if not given. */
  band?: string;
  /** Its text's boxes, in viewport px. */
  rects: Iterable<DOMRectReadOnly>;
  /** Under a pointer, or with its tools open: the ink deepens. */
  deep?: boolean;
}

/** One highlight's run along one line, in the layer's own px. */
export interface PenLine {
  /** The highlight's id and the line's place among its lines: `id:2`. */
  key: string;
  id: string;
  colour: string;
  band: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  deep: boolean;
}

/**
 * The highlights line by line: one run per highlight per line, across every
 * box the line has of it. `origin` is the layer's box in the viewport, and
 * `scale` how far it is scaled, as a page in the middle of a turn may be.
 */
export function linesOf(
  highlights: Iterable<PenHighlight>,
  origin: { left: number; top: number },
  scale = 1,
): PenLine[] {
  const lines = new Map<string, PenLine>();
  for (const highlight of highlights) {
    const { id, colour } = highlight;
    const band = highlight.band || colour;
    const deep = highlight.deep ?? false;
    for (const rect of highlight.rects) {
      if (rect.width < 0.5 || rect.height < 0.5) continue;
      const left = (rect.left - origin.left) / scale;
      const top = (rect.top - origin.top) / scale;
      const right = (rect.right - origin.left) / scale;
      const bottom = (rect.bottom - origin.top) / scale;
      const at = `${id}@${Math.round((top + bottom) / 2)}`;
      const line = lines.get(at);
      if (line) {
        line.left = Math.min(line.left, left);
        line.right = Math.max(line.right, right);
        line.top = Math.min(line.top, top);
        line.bottom = Math.max(line.bottom, bottom);
        line.deep ||= deep;
        continue;
      }
      lines.set(at, {
        key: at,
        id,
        colour,
        band,
        left,
        top,
        right,
        bottom,
        deep,
      });
    }
  }
  const ordered = [...lines.values()].sort(
    (a, b) => a.top - b.top || a.left - b.left,
  );
  // Keyed by the highlight and its line, so a stroke keeps its shape when
  // the text moves.
  const count = new Map<string, number>();
  for (const line of ordered) {
    const index = count.get(line.id) ?? 0;
    count.set(line.id, index + 1);
    line.key = `${line.id}:${index}`;
  }
  return ordered;
}
