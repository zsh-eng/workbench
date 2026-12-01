import { z } from "zod";
import type { GeneratedMark } from "./generated";

/** An agent session whose edited files a comparison can keep (session-edits.ts). */
export const editSessionSchema = z.object({
  agent: z.enum(["claude", "codex", "pi"]),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});
export type EditSession = z.infer<typeof editSessionSchema>;
/** At most this many paths in one comparison. */
export const MAX_COMPARISON_PATHS = 2000;
/**
 * A Git comparison can keep only some files: `paths`, relative to the
 * checkout (a folder keeps the files in it), or the files that `session`
 * edited. An empty list keeps no file.
 */
const scope = {
  paths: z.array(z.string().min(1).max(4096)).max(MAX_COMPARISON_PATHS).optional(),
  session: editSessionSchema.optional(),
};

export const comparisonSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("working"),
    /** From the merge base of this ref and HEAD, not from HEAD: the branch's
     * commits since it left `base`, and its uncommitted changes. */
    base: z.string().min(1).max(256).optional(),
    ...scope,
  }),
  z.object({ kind: z.literal("staged"), ...scope }),
  z.object({ kind: z.literal("unstaged"), ...scope }),
  z.object({ kind: z.literal("commit"), commit: z.string().min(1).max(256), ...scope }),
  z.object({
    kind: z.literal("range"),
    base: z.string().min(1).max(256),
    head: z.string().min(1).max(256),
    includeBase: z.boolean().optional(),
    mergeBase: z.boolean().optional(),
    ...scope,
  }),
  z.object({ kind: z.literal("patch"), path: z.string().min(1).max(4096) }),
  z.object({
    kind: z.literal("files"),
    oldPath: z.string().min(1).max(4096),
    newPath: z.string().min(1).max(4096),
  }),
]);
export type Comparison = z.infer<typeof comparisonSchema>;
/** Stable wire identity. Object property order and an omitted false flag do not
 * change the comparison. Inclusive ranges must remain distinct. */
export function comparisonKey(value: Comparison): string {
  const parsed = comparisonSchema.parse(value);
  if (parsed.kind === "range")
    return JSON.stringify({
      ...parsed,
      includeBase: !!parsed.includeBase,
      mergeBase: !!parsed.mergeBase,
    });
  return JSON.stringify(parsed);
}

export const reviewRequestSchema = z.object({
  repo: z.string().min(1).max(4096),
  comparison: comparisonSchema,
});
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;
export interface Repository {
  path: string;
  name: string;
  head: string;
  branch: string;
  shallow: boolean;
  git?: boolean;
}
export interface Worktree {
  path: string;
  head: string;
  branch: string;
  bare?: boolean;
  /** Made with `git worktree add`, so Git can remove it. Git lists the main
   * checkout first, without this mark. */
  linked?: boolean;
}
export interface Session {
  protocol: 1;
  repository: Repository;
  worktrees: Worktree[];
  repositoryId?: string;
  repositories?: RegisteredRepository[];
  initialComparison?: Comparison;
}
export interface Branch {
  name: string;
  head: string;
  worktreePath?: string;
  current: boolean;
}
/** One local Git repository; linked worktrees share this identity. */
export interface RegisteredRepository {
  id: string;
  path: string;
  name: string;
  branches: Branch[];
  worktrees: Worktree[];
  /** The branch that work lands on: origin's default branch, else main,
   * master, develop, or trunk, whichever the repository has. */
  defaultBranch?: string;
  error?: string;
}

/** The branch of the repository's main checkout, which New thread's
 * Checkout works on. */
export function baseOf(repository: Pick<RegisteredRepository, "path" | "worktrees"> | undefined) {
  return repository?.worktrees.find((tree) => tree.path === repository.path && !tree.linked)
    ?.branch;
}

/** The branch that work lands on, such as main: the repository's default
 * branch, else the branch of its main checkout. */
export function landingBranch(
  repository: Pick<RegisteredRepository, "path" | "worktrees" | "defaultBranch"> | undefined,
) {
  return repository?.defaultBranch ?? baseOf(repository);
}

/** Where a checkout's Changes start: the base branch, when the checkout is on
 * another branch or none (Branch); otherwise HEAD (Working, undefined). The
 * base is the one that the reader chose for the thread, else the
 * repository's default branch, such as main, whatever branch its main
 * checkout is on. */
export function changesBase(
  repository: Pick<RegisteredRepository, "path" | "worktrees" | "defaultBranch"> | undefined,
  branch: string | null | undefined,
  chosen?: string,
) {
  const base = chosen ?? landingBranch(repository);
  return base && base !== "Detached HEAD" && branch !== base ? base : undefined;
}
export interface Commit {
  id: string;
  parents: string[];
  subject: string;
  author: string;
  /** Git author time as Unix milliseconds. */
  timestamp: number;
  refs: string[];
}
/** A GitHub pull request comment, read-only in Med. */
export interface PullRequestComment {
  id: number;
  author: string;
  body: string;
  createdAt: string;
  url: string;
  /** In the reader's pending review on GitHub: a draft that only they see. */
  draft?: boolean;
}
/** An inline review thread. `line` is null when GitHub marks it outdated. */
export interface PullRequestThread {
  id: number;
  path: string;
  side: "old" | "new";
  line: number | null;
  startLine: number | null;
  originalLine: number | null;
  comments: PullRequestComment[];
}
/** What the review's header says of a pull request. */
export interface PullRequestSummary {
  number: number;
  title: string;
  author: string;
  state: "open" | "draft" | "merged" | "closed";
}
export interface PullRequestComments {
  url: string;
  /** The pull request's head commit; thread lines refer to it. */
  head: string;
  /** Read with the head; a host before this field sends none. */
  pull?: PullRequestSummary;
  fetchedAt: number;
  threads: PullRequestThread[];
  /** General comments on the pull request. */
  conversation: PullRequestComment[];
  /** Review summaries: approvals, change requests, and review text. */
  reviews: (PullRequestComment & { state: string })[];
}
/** How a check ended, or that it has not. Sorts and counts the checks. */
export type PullRequestCheckOutcome = "failed" | "pending" | "cancelled" | "passed" | "skipped";
/** One check of a pull request's head commit: its latest run. */
export interface PullRequestCheck {
  /** The same in each read: its workflow and its name. */
  id: string;
  name: string;
  /** The GitHub Actions workflow, for a check that has one. */
  workflow?: string;
  /** What started it, for a check that runs for two triggers. */
  event?: string;
  outcome: PullRequestCheckOutcome;
  /** GitHub's word for it, such as IN_PROGRESS or TIMED_OUT. */
  state: string;
  startedAt: string | null;
  completedAt: string | null;
  /** Its page: an http or https link. */
  url?: string;
  /** The GitHub Actions job of a failed check, whose log Med can read. */
  job?: number;
}
/** Someone who reviewed the pull request, or whom it asks for a review. */
export interface PullRequestReviewer {
  name: string;
  team?: boolean;
  /** REQUESTED, or the state of their latest review, such as APPROVED. */
  state: string;
}
/** What GitHub says of merging a pull request. */
export interface PullRequestMerge {
  /** MERGEABLE, CONFLICTING, or UNKNOWN while GitHub works it out. */
  mergeable: string;
  /** GitHub's merge state, such as CLEAN, BLOCKED, BEHIND, or DIRTY. */
  status: string;
  /** APPROVED, CHANGES_REQUESTED, or REVIEW_REQUIRED; null with no rule. */
  decision: string | null;
  /** The base's commits that the head does not have. Only an open pull
   * request has this, and only while GitHub can compare the two. */
  behindBy?: number;
  mergedBy?: string;
  /** When it merged, or closed without merging. */
  endedAt?: string;
}
/** How much of the sign-in's GitHub API limit is left. */
export interface GitHubBudget {
  remaining: number;
  limit: number;
  /** When it fills again, in milliseconds since 1970. */
  resetAt: number;
}
/** A pull request as GitHub has it now. Comments come from
 * PullRequestComments, which every review reads. */
export interface LivePullRequest extends PullRequestSummary {
  url: string;
  /** Markdown, as its author wrote it. */
  body: string;
  /** The branch that it merges into. */
  base: string;
  /** Its branch, with the owner's name when that is another repository's. */
  head: string;
  labels: { name: string; color?: string }[];
  /** Failures first, then what still runs. */
  checks: PullRequestCheck[];
  reviewers: PullRequestReviewer[];
  merge: PullRequestMerge;
  budget?: GitHubBudget;
  fetchedAt: number;
}
/** The end of the log of a failed GitHub Actions job. */
export interface PullRequestCheckLog {
  text: string;
  /** How many lines came before `text`. */
  skipped: number;
}
/** Commit message body and size, loaded when a commit card opens. */
export interface CommitDetails {
  id: string;
  /** The message after the subject, without co-author trailers. */
  body: string;
  coAuthors: string[];
  files: number;
  additions: number;
  deletions: number;
}
export interface HistoryPage {
  commits: Commit[];
  cursor: string | null;
  hasMore: boolean;
}
export interface ReviewFile {
  path: string;
  previousPath?: string;
  status: string;
  additions: number;
  deletions: number;
  binary: boolean;
  tooLarge?: boolean;
  untracked?: boolean;
  /** A file that a tool writes (docs/GENERATED.md). False: Git attributes
   * unmark a file that its path would mark. Absent in older captures, where
   * the browser applies the path rule. */
  generated?: GeneratedMark | false;
}
export interface ReviewMetrics {
  gitMs: number;
  totalMs: number;
  patchBytes: number;
  cacheHit: boolean;
}
export interface ReviewResponse {
  id: string;
  repo: string;
  comparison: Comparison;
  base: string;
  head: string;
  label: string;
  files: ReviewFile[];
  patch: string;
  metrics: ReviewMetrics;
  warnings: string[];
  /** Working changes: the commit at HEAD when Med read them. */
  headCommit?: string;
  /** Working changes: the files that differ from HEAD, staged, unstaged, or
   * untracked. Lines in them do not match the HEAD commit's lines. */
  uncommitted?: string[];
}
export interface SourceResponse {
  reviewId: string;
  path: string;
  old: string;
  new: string;
}
export interface ChangeEvent {
  type: "changed" | "ready";
  repo: string;
  revision: number;
  /** True when Git refs/HEAD/branches/worktrees may have changed; false for working-file-only edits. */
  gitChanged?: boolean;
}
/** The body of every failed host request. The host always sends a code; clients read only the message. */
export const apiErrorSchema = z.object({
  error: z.object({ code: z.string().optional(), message: z.string() }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
/** The message of a failed host request, when the body has the host's error shape. */
export function apiErrorMessage(body: unknown): string | undefined {
  const parsed = apiErrorSchema.safeParse(body);
  return parsed.success ? parsed.data.error.message : undefined;
}
/** The agent's comment in the review's guide that a note answers. The note
 * keeps its words: a later guide can replace the comment, and the agent reads
 * them with the reply. */
export const guideCommentRefSchema = z.object({
  id: z.string().min(1).max(32),
  author: z.string().min(1).max(120),
  text: z.string().min(1).max(4000),
});
export type GuideCommentRef = z.infer<typeof guideCommentRefSchema>;
export const noteInputSchema = z.object({
  path: z.string().min(1),
  side: z.enum(["old", "new"]),
  line: z.number().int().positive(),
  endLine: z.number().int().positive().optional(),
  text: z.string().min(1).max(16384),
  parentId: z.string().optional(),
  guideComment: guideCommentRefSchema.optional(),
});
export type NoteInput = z.infer<typeof noteInputSchema>;
/** The agent that wrote a reply with `med review reply`. The user's own
 * comments and replies have no author. */
export const noteAuthorSchema = z.object({
  agent: z.enum(["claude", "codex", "pi", "acp"]),
  /** An ACP agent's own name, such as OpenCode. */
  name: z.string().min(1).max(80).optional(),
  sessionId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/)
    .optional(),
});
export type NoteAuthor = z.infer<typeof noteAuthorSchema>;
export interface Note extends NoteInput {
  id: string;
  createdAt: string;
  updatedAt: string;
  resolution?: "active" | "stale" | "orphaned";
  author?: NoteAuthor;
}
export interface NoteState {
  reviewId: string;
  revision: number;
  notes: Note[];
  /** A commit of a Review's range: the Review's comments on lines that it does not show. */
  hidden?: number;
}
export const noteMutationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), note: noteInputSchema }),
  z.object({ type: z.literal("edit"), id: z.string(), text: z.string().min(1).max(16384) }),
  z.object({ type: z.literal("remove"), id: z.string() }),
]);
export type NoteMutation = z.infer<typeof noteMutationSchema>;
export const notesRequestSchema = z.object({
  reviewId: z.string(),
  expectedRevision: z.number().int().nonnegative(),
  mutation: noteMutationSchema,
});
