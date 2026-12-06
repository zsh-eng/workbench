/** The data a diff view draws: files, their lines, a guided review and a commit. */

export interface DiffLine {
  readonly kind: "context" | "add" | "del";
  readonly oldLine?: number;
  readonly newLine?: number;
  readonly text: string;
}

export interface DiffFile {
  readonly path: string;
  readonly status: "modified" | "added" | "deleted";
  readonly added: number;
  readonly removed: number;
  readonly staged?: boolean;
  readonly hunkHeader: string;
  readonly lines: readonly DiffLine[];
}

/**
 * A patch of files that each have one hunk, for Pierre to read: sample data,
 * which has no patch. A real diff comes with its patch: read that
 * (`diffsOfPatch`), because a `DiffFile` of a real patch has the lines of all
 * its hunks in one list. The numbers of the hunk's line are counted from the
 * lines; the words after them are those of `hunkHeader`.
 */
export function patchOfFiles(files: readonly DiffFile[]): string {
  return files
    .map((file) => {
      const before = file.lines.filter((line) => line.kind !== "add");
      const after = file.lines.filter((line) => line.kind !== "del");
      const about = /^@@.*?@@ ?(.*)$/.exec(file.hunkHeader)?.[1] ?? "";
      const hunk =
        file.lines.length === 0
          ? []
          : [
              `@@ -${before[0]?.oldLine ?? 0},${before.length} +${after[0]?.newLine ?? 0},${after.length} @@${about && ` ${about}`}`,
              ...file.lines.map(
                (line) =>
                  `${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}${line.text}`,
              ),
            ];
      return [
        `diff --git a/${file.path} b/${file.path}`,
        ...(file.status === "added" ? ["new file mode 100644"] : []),
        ...(file.status === "deleted" ? ["deleted file mode 100644"] : []),
        `--- ${file.status === "added" ? "/dev/null" : `a/${file.path}`}`,
        `+++ ${file.status === "deleted" ? "/dev/null" : `b/${file.path}`}`,
        ...hunk,
        "",
      ].join("\n");
    })
    .join("");
}

export interface GuidedReviewSection {
  readonly id: string;
  readonly title: string;
  readonly narrative: string;
  readonly files: readonly DiffFile[];
}

export interface GuidedReviewData {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly revision: number;
  readonly attachedToSession?: string;
  readonly sections: readonly GuidedReviewSection[];
}

export interface CommitDiffData {
  readonly sha: string;
  readonly shortSha: string;
  readonly title: string;
  readonly author: string;
  readonly authoredAt: string;
  readonly parentSha: string;
  readonly files: readonly DiffFile[];
}
