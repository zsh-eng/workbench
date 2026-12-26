import type { ContentAnchor } from "./pagination-v2";
export function sameReaderAnchor(a: ContentAnchor, b: ContentAnchor): boolean {
  if (a.type !== b.type || a.chapterIndex !== b.chapterIndex || a.blockId !== b.blockId)
    return false;
  return (
    a.type === "block" ||
    (b.type === "text" &&
      a.offset.itemIndex === b.offset.itemIndex &&
      a.offset.segmentIndex === b.offset.segmentIndex &&
      a.offset.graphemeIndex === b.offset.graphemeIndex)
  );
}
