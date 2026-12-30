// UTF-16 offsets are shared with CodeMirror. Never publish a dangling
// surrogate to Markdown, IndexedDB or Loro. A stored prefix must also be
// reproducible on machines with different Unicode segmentation data.
export const previewLimit = 12_000;
export function notePrefix(text: string) {
  if (text.length <= previewLimit) return text;
  const end = (text.codePointAt(previewLimit - 1) ?? 0) > 0xffff ? previewLimit - 1 : previewLimit;
  return text.slice(0, end);
}

let graphemes: Intl.Segmenter | undefined;
// Labels become editable Markdown when a suggestion or image is inserted.
// Keep a partial glyph (e.g. a combining mark or family emoji) out of it.
export function labelPrefix(text: string, limit: number) {
  if (text.length <= limit) return text;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const end = graphemes.segment(text).containing(limit)?.index ?? limit;
  return text.slice(0, end);
}
