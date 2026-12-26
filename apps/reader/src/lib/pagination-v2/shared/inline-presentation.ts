import type { InlineRole, PreparedInlineItem } from "./types";

const DEFAULT_FONT_SIZE_PX = 16;
const NOTE_REF_RAISE_FACTOR = 0.5;
const SUPERSCRIPT_RAISE_FACTOR = 0.34;

export const SUPERSCRIPT_FONT_SCALE = 0.72;

export function getFontSizePx(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  if (!match) return DEFAULT_FONT_SIZE_PX;

  const size = Number.parseFloat(match[1] ?? "");
  return Number.isFinite(size) && size > 0 ? size : DEFAULT_FONT_SIZE_PX;
}

/** A highlight or change of type can split a reference across runs.
 * Reserve only the outside edges, unless the book supplies them itself. */
export function prepareNoteBrackets(items: PreparedInlineItem[]) {
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.inlineRole !== "note-ref") continue;
    const prev = item.leadingGap ? undefined : items[i - 1];
    const next = items[i + 1]?.leadingGap ? undefined : items[i + 1];
    const side = getFontSizePx(item.font) * 0.5;
    const left =
      item.rawText.startsWith("[") ||
      prev?.rawText.endsWith("[") ||
      (prev?.inlineRole === "note-ref" && prev.link?.href === item.link?.href)
        ? 0
        : side;
    const right =
      item.rawText.endsWith("]") ||
      next?.rawText.startsWith("]") ||
      (next?.inlineRole === "note-ref" && next.link?.href === item.link?.href)
        ? 0
        : side;
    item.noteBrackets = { left, right };
    item.chromeWidth = left + right;
  }
}

export function getInlineRaisePx(inlineRole: InlineRole | undefined, font: string): number {
  const fontSizePx = getFontSizePx(font);
  if (inlineRole === "note-ref") {
    return Math.round(fontSizePx * NOTE_REF_RAISE_FACTOR);
  }
  if (inlineRole === "superscript") {
    return Math.round(fontSizePx * SUPERSCRIPT_RAISE_FACTOR);
  }
  return 0;
}
