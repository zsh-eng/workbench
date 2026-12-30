import type { FileDiffMetadata } from "@pierre/diffs";
import { diffsOfPatch, type DiffSide } from "@/shared/diff-lines";

// Reads of one file's diff as Pierre parses it. The host quotes code with
// them when it writes a review file, so the code is in `@/shared`.
export * from "@/shared/diff-lines";

/** A patch as Pierre read it: the diff of each file by its path, and of each part of the patch. */
export interface PatchDiffs {
  diffs: ReadonlyMap<string, FileDiffMetadata>;
  /** The files of each part of the patch (`diff --git …` to the next one), by the part's text. */
  parts: ReadonlyMap<string, readonly FileDiffMetadata[]>;
}

/**
 * Reads a patch that comes again and again, as the working diff of a
 * checkout does. A file whose part of the patch is the same as in `before`
 * keeps its object: Pierre draws a file again only for a new object, so a
 * change of one file does not draw the others again, and it is not parsed
 * again.
 */
export function diffsOfPatchAfter(patch: string, before?: PatchDiffs): PatchDiffs {
  const diffs = new Map<string, FileDiffMetadata>();
  const parts = new Map<string, readonly FileDiffMetadata[]>();
  for (const part of patch.split(/^(?=diff --git )/m)) {
    if (!part.trim()) continue;
    const files = before?.parts.get(part) ?? [...new Set(diffsOfPatch(part).values())];
    parts.set(part, files);
    for (const file of files) {
      diffs.set(file.name, file);
      if (file.prevName !== undefined && !diffs.has(file.prevName)) diffs.set(file.prevName, file);
    }
  }
  return { diffs, parts };
}

/** Number of code rows the reader actually sees. The file-wide count
 * includes unchanged stretches collapsed to a single separator. */
export function visibleDiffLines(file: FileDiffMetadata): number {
  let lines = 0;
  for (const hunk of file.hunks) {
    lines += hunk.unifiedLineCount;
    const last = hunk.hunkContent.at(-1);
    if (last?.type === "context") {
      if (hunk.noEOFCRAdditions || hunk.noEOFCRDeletions) lines++;
    } else if (last) {
      if (last.deletions && hunk.noEOFCRDeletions) lines++;
      if (last.additions && hunk.noEOFCRAdditions) lines++;
    }
  }
  return lines;
}

/** Unified display order, shared by Find and the first, uncoloured paint.
 * Read an unchanged line from the new side, and removals before additions.
 */
export function eachDiffLine(
  file: FileDiffMetadata,
  read: (side: DiffSide, index: number, line: number, context?: boolean) => void,
  gap?: (lines: number) => void,
  endMarker?: (side?: DiffSide) => void,
) {
  for (const hunk of file.hunks) {
    if (hunk.collapsedBefore) gap?.(hunk.collapsedBefore);
    // The number of the line at an index of the file's lines, in this hunk.
    const added = (index: number) => hunk.additionStart + (index - hunk.additionLineIndex);
    const removed = (index: number) => hunk.deletionStart + (index - hunk.deletionLineIndex);
    for (const part of hunk.hunkContent) {
      if (part.type === "context") {
        for (let at = 0; at < part.lines; at++)
          read("new", part.additionLineIndex + at, added(part.additionLineIndex + at), true);
        if (part === hunk.hunkContent.at(-1) && (hunk.noEOFCRAdditions || hunk.noEOFCRDeletions))
          endMarker?.();
        continue;
      }
      for (let at = 0; at < part.deletions; at++)
        read("old", part.deletionLineIndex + at, removed(part.deletionLineIndex + at));
      const last = part === hunk.hunkContent.at(-1);
      if (last && part.deletions && hunk.noEOFCRDeletions) endMarker?.("old");
      for (let at = 0; at < part.additions; at++)
        read("new", part.additionLineIndex + at, added(part.additionLineIndex + at));
      if (last && part.additions && hunk.noEOFCRAdditions) endMarker?.("new");
    }
  }
}
