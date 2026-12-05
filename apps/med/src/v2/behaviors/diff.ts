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
