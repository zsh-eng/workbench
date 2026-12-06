import type { FileDiffMetadata } from "@pierre/diffs";
import { diffsOfPatch } from "@/shared/diff-lines";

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
