import { reviewAddress } from "../../shared/review-link";
import { codexReviewsSchema, type CodexReviewRun } from "../../shared/codex-review";
import type { ReviewGuide, SavedCommit } from "../../shared/review-guide";
import { readBrowserToken } from "./auth";
import { REVIEW_UPDATED } from "./workspaces";
import {
  savedReviewSchema,
  savedFeedbackSchema,
  fileCommentSchema,
  type FileComment,
  type FileCommentMutation,
  type SavedIteration,
  type SavedReview,
  type SavedFeedback,
  type SavedReviewTarget,
  type Since,
  sinceSchema,
} from "../../shared/saved-review";
import { changesBase, comparisonKey } from "../../shared/protocol";
import type { PendingReviewInput } from "./pending-review";
import {
  reviewNoteThread,
  validateReviewNoteRemoval,
  validateReviewNoteText,
} from "../../shared/hunk/noteValidation";
import { useSyncExternalStore } from "react";
import { z } from "zod";
import type { FileDiffMetadata } from "@pierre/diffs";
import type {
  Branch,
  CommitDetails,
  Comparison,
  NoteMutation,
  NoteState,
  LivePullRequest,
  PullRequestCheckLog,
  PullRequestComments,
  RegisteredRepository,
  ReviewResponse,
  Session,
  SourceResponse,
} from "../../shared/protocol";
import {
  createInitialReviewState,
  parseReviewPatch,
  projectAuthoritativeNotes,
  projectResponse,
  reduceReviewState,
  reviewFileMatchesFilter,
  type ParsedReviewFile,
  type ReviewDocumentV1,
  type ReviewState,
} from "../../shared/review";
import { ByteLru } from "../../shared/byte-lru";
import {
  branchCommitsSchema,
  branchesSchema,
  createApi,
  eventSchema,
  commitDetailsSchema,
  pullRequestCommentsSchema,
  livePullRequestSchema,
  pullRequestCheckLogSchema,
  revealSchema,
  openInSchema,
  type OpenInLinks,
  HttpError,
  unanswered,
  notesSchema,
  repositoriesSchema,
  reviewSchema,
  sessionSchema,
  sourceSchema,
} from "./api";
import { browserFetch } from "./live";
import { generatedMark } from "./generated";
import { readServerEvents } from "./sse";
import { reviewChanges, reviewPlace } from "./review-place";

export type { ParsedReviewFile } from "../../shared/review";
const driftSchema = z.object({ changed: z.boolean() });
export interface ReviewControllerSnapshot {
  savedReview: SavedReview | null;
  /** The thread's comments on lines of files (`gc` in a file). */
  fileComments: FileComment[];
  savedTargetId: string | null;
  savedView: boolean;
  /** Changes show a place that the reader chose, apart from the checkout of
   * the review on screen: they are not that review's Changes. */
  apart: boolean;
  /** The saved view shows only what changed since this earlier version. */
  savedSince: number | null;
  /** The diff belongs to the thread's Review: a saved version, or a commit
   * of a version's range. Otherwise it is the checkout's live Changes. */
  inReview: boolean;
  /**
   * The captured target of the saved review's latest iteration whose checkout
   * has changed since the capture, such as by an agent that did not hand off.
   */
  savedDrift: string | null;
  session: Session | null;
  repositories: RegisteredRepository[];
  activeRepositoryId: string | null;
  branches: Branch[];
  branchesError: string | null;
  activeBranch: string | null;
  historyRef: string | null;
  sourceRevision: number;
  review: ReviewResponse | null;
  files: ParsedReviewFile[];
  visibleFiles: ParsedReviewFile[];
  notes: NoteState | null;
  notesError: string | null;
  comparison: Comparison;
  selectedFileId: string | null;
  filter: string;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  connection: "connecting" | "connected" | "reconnecting" | "closed";
  metrics: { requestMs: number; parseMs: number; cacheHit: boolean } | null;
  semantic: ReviewState | null;
  /** The commits of the branch whose changes show live, from its merge base
   * with the base to its head. */
  branchCommits: {
    repo: string;
    base: string;
    head: string;
    commits: SavedCommit[];
    more: boolean;
  } | null;
}

/** The commits that live Changes list beside their files. A thread whose
 * Review covers a range of this repository lists that range's, so the list
 * is the same in both tabs; otherwise the branch's own commits show. */
export function changesCommits(
  snapshot: ReviewControllerSnapshot,
): { commits: readonly SavedCommit[]; more?: boolean } | undefined {
  const branch = snapshot.branchCommits;
  return (
    reviewRange(snapshot) ??
    (branch && branch.repo === snapshot.session?.repository.path ? branch : undefined)
  );
}
function reviewRange(snapshot: ReviewControllerSnapshot) {
  const target = snapshot.savedReview?.targets.find((entry) => entry.id === snapshot.savedTargetId);
  return target?.commits?.length && target.repositoryId === snapshot.activeRepositoryId
    ? { commits: target.commits, more: target.moreCommits }
    : undefined;
}
/** Resolves when the browser is idle, or after a second. */
const idle = () =>
  new Promise<void>((resolve) =>
    "requestIdleCallback" in globalThis
      ? requestIdleCallback(() => resolve(), { timeout: 1000 })
      : setTimeout(resolve, 200),
  );

export interface ReviewControllerOptions {
  token?: string;
  savedReviewId?: string;
  fetch?: typeof fetch;
  parsePatch?: (patch: string) => Promise<FileDiffMetadata[]>;
  cacheBytes?: number;
  events?: boolean;
  /** A workspace's repository and branch; without it the host's default opens. */
  start?: { path?: string; repositoryId?: string; branch?: string };
  /** Restored user-chosen checkout for a thread (survives reload / pool eviction). */
  initialView?: { path: string; repositoryId?: string; branch?: string };
  /** The thread that the workspace shows: where its session works now, and
   * the base that the reader chose for that checkout's Changes. Changes show
   * it when the review on screen has no live checkout of its own. */
  thread?: ThreadPlace;
  /** Resolves when the pane that leads the workspace, such as its agent
   * session, is ready. A saved diff and the checkout's Git state wait for it
   * before they take the main thread, so they do not hold the session. */
  lead?: () => Promise<void>;
}

export interface ThreadPlace {
  id: string;
  path?: string;
  repositoryId?: string;
  base?: string;
}

export interface ReviewController {
  getSnapshot(): ReviewControllerSnapshot;
  subscribe(listener: () => void): () => void;
  initialize(): Promise<void>;
  /** A thread's first hand-off joins its workspace in place: the Review tab
   * comes, and the reader stays where they are. Returns true when attached. */
  attachSavedReview(id: string): Promise<boolean>;
  selectSavedTarget(id: string): Promise<void>;
  returnToSavedReview(): Promise<void>;
  /** The Review tab: the version shown last, or the current one. */
  showReview(): Promise<void>;
  /** Shows the Review's version as only what changed since an earlier version. */
  showSince(from: number): Promise<void>;
  /** Marks a version read: the reader opened it. */
  markRead(version: number): Promise<void>;
  /** Places lines of the Review's version on the commit that shows: each
   * line there, or null when the commit does not show it. */
  placeLines(
    lines: readonly { path: string; side: "old" | "new"; line: number; endLine?: number }[],
  ): Promise<({ line: number; endLine?: number } | null)[]>;
  /** The Changes tab: the live comparison of the place that the reader chose
   * for the thread (selectBranch, selectWorktree), else of the checkout of
   * the review on screen, else of the checkout where the view started. It is the
   * one that the reader chose last, or by default the branch's changes on a
   * branch other than its base, and the working changes on the base. */
  showChanges(): Promise<void>;
  /** Changes again after a commit of the list beside them: the live
   * comparison that showed before it. */
  showAllChanges(): Promise<void>;
  /** The thread's agent works somewhere else now, such as another repository
   * or branch, or the reader chose another base. What the thread shows stays:
   * only the agent's first place, when none was known, opens. */
  follow(place: ThreadPlace): Promise<void>;
  /** Shows the branch's changes since `comparison.base`. On the thread's own
   * checkout, the thread keeps that base. */
  setChangesBase(comparison: Extract<Comparison, { kind: "working" }>): Promise<void>;
  copyFeedback(): Promise<SavedFeedback>;
  /** The saved review's GitHub pull request comments, read-only. `refresh`
   * skips the host's 30-second cache. */
  loadPullRequestComments(refresh?: boolean): Promise<PullRequestComments>;
  /** The review's pull request as GitHub has it now. */
  loadLivePullRequest(refresh?: boolean): Promise<LivePullRequest>;
  /** The end of a failed GitHub Actions job's log. */
  loadCheckLog(job: number): Promise<PullRequestCheckLog>;
  /** Changes the reader's pending review on GitHub, then reads the comments again. */
  changePullRequestReview(input: PendingReviewInput): Promise<PullRequestComments>;
  /** Reads the saved review's details again, such as a pull request that
   * the host linked, and the thread's comments on files. */
  refreshSavedReview(): Promise<void>;
  /** Codex reviews of the saved review's checkouts, with their findings. */
  loadCodexReviews(): Promise<CodexReviewRun[]>;
  /** The files of a version that changed since the reader's last review;
   * null before version 2. */
  loadSince(version: number): Promise<Since | null>;
  clearSavedComments(expectedRevision: number): Promise<void>;
  /** Captures the review's comparisons again, as its next version. */
  refreshReview(): Promise<SavedIteration | undefined>;
  /** Replace or remove the current iteration's guide. */
  setSavedGuide(guide: ReviewGuide | null): Promise<void>;
  /** Comment on lines of a file, or change such a comment; returns the
   * thread's comments then. */
  commentFile(mutation: FileCommentMutation): Promise<FileComment[]>;
  /** Starts an installed agent on the review, in its checkout: the review
   * becomes the new session's. Returns the session's thread. */
  startSession(preset: string): Promise<string>;
  /** Save the current Git comparison as a review and return its ID. */
  saveReview(input: { title: string }): Promise<string>;
  /** `inReview`: a commit of the Review's range, not a live comparison. */
  selectComparison(comparison: Comparison, inReview?: boolean): Promise<void>;
  refresh(): Promise<void>;
  /** Stop live updates while the workspace is hidden. */
  suspend(): void;
  /** Restart live updates and reconcile what changed while hidden. */
  resume(): void;
  loadCommitDetails(id: string, signal?: AbortSignal): Promise<CommitDetails>;
  /** Shows a working-tree file in the system file manager. */
  revealPath(repo: string, path: string): Promise<void>;
  /** Open in's editors and code host link for a checkout. */
  openInLinks(repo: string): Promise<OpenInLinks>;
  /** Opens a working-tree file in an editor at a line. */
  openInEditor(repo: string, path: string, line: number, editor: string): Promise<void>;
  selectWorktree(path: string, repositoryId?: string): Promise<void>;
  selectBranch(name: string, repositoryId?: string): Promise<void>;
  addRepository(path: string): Promise<void>;
  removeRepository(id: string): Promise<void>;
  refreshRepositories(): Promise<void>;
  revealFile(id: string): void;
  setFilter(text: string): void;
  loadSources(path: string): Promise<SourceResponse>;
  /** Reads a file's full text ahead, while nothing else loads, so that its
   * first context expansion does not wait for the host. Undefined when it
   * does not read now. */
  preloadSources(path: string): Promise<SourceResponse> | undefined;
  mutateNote(mutation: NoteMutation): Promise<void>;
  dispose(): void;
}

interface CachedReview {
  response: ReviewResponse;
  files: ParsedReviewFile[];
  document: ReviewDocumentV1;
}
const savedKey = (reviewId: string, targetId: string, since: number | null = null) =>
  JSON.stringify(["saved", reviewId, targetId, ...(since ? [since] : [])]);
/** The file that a review selects first: the first that a tool did not write,
 * since generated files fold at the stream's end (docs/GENERATED.md). */
function firstFile(files: readonly ParsedReviewFile[]): string | null {
  return (files.find((file) => !generatedMark(file.info)) ?? files[0])?.id ?? null;
}
function immutableComparison(comparison: Comparison): boolean {
  const objectId = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;
  // A session's edited files grow while it works.
  if ("session" in comparison && comparison.session) return false;
  return comparison.kind === "commit"
    ? objectId.test(comparison.commit)
    : comparison.kind === "range" &&
        objectId.test(comparison.base) &&
        objectId.test(comparison.head);
}
/** O(files) memory budget estimate without serializing multi-MB patches on the main thread. */
function estimateRetainedBytes(value: unknown): number {
  if (value && typeof value === "object" && "response" in value && "files" in value) {
    const entry = value as {
      response?: { patch?: string; metrics?: { patchBytes?: number } };
      files?: readonly { path?: string; additions?: number; deletions?: number }[];
    };
    const patchBytes = entry.response?.metrics?.patchBytes ?? entry.response?.patch?.length ?? 0;
    const fileOverhead = (entry.files?.length ?? 0) * 1024;
    return Math.max(4096, patchBytes * 6 + fileOverhead);
  }
  if (typeof value === "string") return value.length * 4;
  return JSON.stringify(value).length * 4;
}
function message(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}
function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

/** The comparisons of a saved review's current iteration, or all of its own
 * comparisons when it has no iterations. Commented commits are not included. */
export function currentTargets(saved: SavedReview) {
  const ids = saved.iterations?.at(-1)?.targetIds;
  const own = saved.targets.filter((target) => !target.commentReviewId);
  return ids ? own.filter((target) => ids.includes(target.id)) : own;
}

/** The comparison of a review that its Changes belong to: the one that
 * shows, else its current version's first. */
export const changesTarget = (
  saved: SavedReview | null | undefined,
  shown: string | null | undefined,
) =>
  saved
    ? (saved.targets.find((entry) => entry.id === shown) ?? currentTargets(saved)[0])
    : undefined;

/** Whether the saved review has a comparison of its own to show. */
export const hasReview = (saved: SavedReview) =>
  saved.targets.some((target) => !target.commentReviewId);

/** The repository list that a window reads now; windows that open with it share it. */
const catalogues = new WeakMap<typeof fetch, Promise<z.infer<typeof repositoriesSchema>>>();

/** Reads that a pointer on a thread starts before the click, by address. */
const WARM_MS = 10_000;
/** A saved review read this recently is current enough to open a target. */
const SAVED_FRESH_MS = 2000;
const warmed = new WeakMap<
  typeof fetch,
  Map<string, { at: number; value: Promise<unknown>; taken?: boolean }>
>();
/** A warm read of `path`, which its schema already checked, or undefined.
 * Each read serves one window; it stays known, so the pointer that rests on
 * the thread again does not read it twice. */
function takeWarm<T>(fetcher: typeof fetch, path: string) {
  const known = warmed.get(fetcher)?.get(path);
  if (!known || known.taken || performance.now() - known.at >= WARM_MS) return undefined;
  known.taken = true;
  return known.value as Promise<T>;
}
/** A warm read of `path`, or a new one that a pointer's read ahead then skips. */
function readWarm<T>(fetcher: typeof fetch, path: string, read: () => Promise<T>) {
  const known = takeWarm<T>(fetcher, path);
  if (known) return known;
  let paths = warmed.get(fetcher);
  if (!paths) warmed.set(fetcher, (paths = new Map()));
  const value = read();
  paths.set(path, { at: performance.now(), value, taken: true });
  value.catch(() => paths.get(path)?.value === value && paths.delete(path));
  return value;
}

/**
 * Reads a saved review, its first diff, and its checkout's session ahead of
 * its window, such as while the pointer rests on its thread. The window that
 * opens next uses them.
 */
export function prefetchSavedReview(reviewId: string, fetcher: typeof fetch = browserFetch) {
  let paths = warmed.get(fetcher);
  if (!paths) warmed.set(fetcher, (paths = new Map()));
  const path = `/api/reviews/${encodeURIComponent(reviewId)}`;
  const known = paths.get(path);
  if (known && performance.now() - known.at < WARM_MS) return;
  const api = createApi(fetcher, readBrowserToken());
  const at = performance.now();
  const saved = api.json(path, savedReviewSchema);
  saved.catch(() => paths.delete(path));
  paths.set(path, { at, value: saved });
  void saved.then(
    (review) => {
      const first = currentTargets(review)[0] ?? review.targets[0];
      if (!first) return;
      const target = `${path}/targets/${encodeURIComponent(first.id)}/review`;
      const value = api.json(target, reviewSchema);
      value.catch(() => paths.delete(target));
      paths.set(target, { at, value });
      const checkout = `/api/session?${query({ repo: first.repo })}`;
      const session = api.json(checkout, sessionSchema);
      session.catch(() => paths.delete(checkout));
      paths.set(checkout, { at, value: session });
    },
    () => {},
  );
}

export function createReviewController(options: ReviewControllerOptions = {}): ReviewController {
  const token = options.token ?? readBrowserToken();
  // A workspace names its review or branch; otherwise the page address does.
  // A thread's first hand-off sets it later (`attachSavedReview`).
  let savedReviewId =
    options.savedReviewId ??
    (options.start || typeof location === "undefined"
      ? undefined
      : reviewAddress(location.pathname));
  const fetcher = options.fetch ?? browserFetch;
  const api = createApi(fetcher, token);
  /** The repository list: a warm read, the read another window waits for, or a new one. */
  const readCatalogue = () => {
    const known =
      takeWarm<z.infer<typeof repositoriesSchema>>(fetcher, "/api/repositories") ??
      catalogues.get(fetcher);
    if (known) return known;
    const value = api.json("/api/repositories", repositoriesSchema);
    catalogues.set(fetcher, value);
    const forget = () => {
      if (catalogues.get(fetcher) === value) catalogues.delete(fetcher);
    };
    value.then(forget, forget);
    return value;
  };
  const parse =
    options.parsePatch ??
    (async (patch: string) => {
      if (patch.length > 256 * 1024) throw new Error("This patch requires the background parser.");
      return parseReviewPatch(patch);
    });
  const reviewCache = new ByteLru<CachedReview>(options.cacheBytes ?? 24 * 1024 * 1024, 24);
  /** The live comparison shown last. Coming back to Changes shows it at once
   * while a read checks it, as an edit in the worktree does. */
  let lastLive: { key: string; entry: CachedReview } | undefined;
  const sourceCache = new ByteLru<SourceResponse>(8 * 1024 * 1024, 12, (_key, source) => {
    if (snapshot.review?.id !== source.reviewId || !snapshot.semantic) return;
    const file = snapshot.files.find((entry) => entry.path === source.path);
    if (!file) return;
    const sourceStatusByFileKey = { ...snapshot.semantic.sourceStatusByFileKey };
    delete sourceStatusByFileKey[file.id];
    update({ semantic: { ...snapshot.semantic, sourceStatusByFileKey } });
  });
  const listeners = new Set<() => void>();
  let snapshot: ReviewControllerSnapshot = {
    savedReview: null,
    fileComments: [],
    savedTargetId: null,
    savedView: false,
    apart: false,
    savedSince: null,
    inReview: false,
    savedDrift: null,
    session: null,
    repositories: [],
    activeRepositoryId: null,
    branches: [],
    branchesError: null,
    activeBranch: null,
    historyRef: null,
    sourceRevision: 0,
    review: null,
    files: [],
    visibleFiles: [],
    notes: null,
    notesError: null,
    comparison: { kind: "working" },
    selectedFileId: null,
    filter: "",
    status: "idle",
    error: null,
    connection: "closed",
    metrics: null,
    semantic: null,
    branchCommits: null,
  };
  // Keep failed write text available if a pending navigation finishes afterward.
  let noteWriteRecovery: string | null = null;
  let hasRepositoryCatalogue = false;
  let catalogueGeneration = 0;
  let catalogueAbort: AbortController | undefined;
  let activeTarget: string | undefined;
  let restoreFilePath: string | null = null;
  let activeTargetRepositoryId: string | null = null;
  const navigation = new Map<
    string,
    {
      repositoryId: string | null;
      comparison: Comparison;
      filter: string;
      selectedFileId: string | null;
      selectedFilePath: string | null;
    }
  >();
  const targetKey = (repositoryId: string, path: string, branch: string | null) =>
    JSON.stringify([repositoryId, branch ? "branch" : "worktree", branch ?? path]);
  const rememberTarget = () => {
    if (!activeTarget || !snapshot.session) return;
    navigation.delete(activeTarget);
    navigation.set(activeTarget, {
      repositoryId: activeTargetRepositoryId,
      comparison: snapshot.comparison,
      filter: snapshot.filter,
      selectedFileId: snapshot.selectedFileId,
      selectedFilePath:
        snapshot.files.find((file) => file.id === snapshot.selectedFileId)?.path ?? restoreFilePath,
    });
    while (navigation.size > 32) navigation.delete(navigation.keys().next().value!);
  };
  let branchGeneration = 0;
  let branchAbort: AbortController | undefined;
  let disposed = false;
  let suspended = false;
  let workspaceGeneration = 0;
  let reviewGeneration = 0;
  let reviewAbort: AbortController | undefined;
  /** When the window last read its saved review. */
  let savedReadAt = -Infinity;
  /** A checkout's session that a saved review reads with its first diff. */
  let presession: { repo: string; value: Promise<z.infer<typeof sessionSchema>> } | null = null;
  /** A saved review's first diff, which needs no Git, so it shows before its
   * checkout's session. The workspace that the session opens keeps it. */
  let leading: { target: SavedReviewTarget; generation: number; load: Promise<boolean> } | null =
    null;
  let sessionAbort: AbortController | undefined;
  let eventAbort: AbortController | undefined;
  let eventTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** A change event came, and its reload has not run yet. */
  let refreshPending = false;
  /** Latched across debounced SSE notices so a working-file edit never masks a Git ref change. */
  let pendingGitChanged = false;
  /** The checkout's revision that this workspace's event stream named last. A
   * stream that starts again after `resume()` compares its first one with it. */
  let eventRevision: { workspace: number; value: number } | undefined;
  let reconnectDelay = 500;
  const sourceRequests = new Map<
    string,
    { abort: AbortController; promise: Promise<SourceResponse>; ahead: boolean }
  >();
  const update = (patch: Partial<ReviewControllerSnapshot>) => {
    if (disposed) return;
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const isCurrent = (generation: number) => !disposed && generation === reviewGeneration;
  const filtered = (files: ParsedReviewFile[], filter: string) =>
    files.filter((file) =>
      reviewFileMatchesFilter({ path: file.path, previousPath: file.info.previousPath }, filter),
    );
  const cancelSources = () => {
    for (const { abort } of sourceRequests.values()) abort.abort();
    sourceRequests.clear();
  };

  function savedTargetUrl() {
    return snapshot.savedView && snapshot.savedReview && snapshot.savedTargetId
      ? `/api/reviews/${encodeURIComponent(snapshot.savedReview.id)}/targets/${encodeURIComponent(snapshot.savedTargetId)}`
      : null;
  }
  /** `?since=N` while the saved view shows only what changed since version N. */
  const sinceQuery = () =>
    snapshot.savedSince ? `?${query({ since: String(snapshot.savedSince) })}` : "";
  /** A commit of the Review's range: its comments with the version's (`?target=`). */
  function browsingUrl(reviewId: string, action: "notes" | "place") {
    const saved = snapshot.savedReview;
    if (!saved) return null;
    const lens =
      snapshot.inReview && snapshot.savedTargetId && snapshot.comparison.kind === "commit"
        ? `?${query({ target: snapshot.savedTargetId })}`
        : "";
    return `/api/reviews/${encodeURIComponent(saved.id)}/browsing/${encodeURIComponent(reviewId)}/${action}${lens}`;
  }
  /** The URL of the shown diff's comments in a saved review. */
  function savedNoteUrl(reviewId = snapshot.review?.id) {
    const target = savedTargetUrl();
    if (target) return `${target}/notes${sinceQuery()}`;
    return reviewId ? browsingUrl(reviewId, "notes") : null;
  }
  /**
   * Where the shown comments came from. A commit of the Review's range and the
   * same commit in Changes share a review ID, but the first one also shows the
   * version's comments, with their own revision: comments from one URL never
   * stand for the other's.
   */
  let notesSource: string | null = null;
  const notesSourceFor = (reviewId?: string) => savedNoteUrl(reviewId) ?? "/api/notes";
  async function refreshSavedMetadata() {
    const id = snapshot.savedReview?.id;
    // The saved review has its own revision and count. Refresh only after local
    // writes settle, and discard a response if another write started meanwhile.
    if (!id || disposed || writingNotes) return;
    const writeEpoch = noteWriteEpoch;
    savedReadAt = performance.now();
    const savedReview = await api.json(`/api/reviews/${encodeURIComponent(id)}`, savedReviewSchema);
    if (
      !disposed &&
      !writingNotes &&
      writeEpoch === noteWriteEpoch &&
      snapshot.savedReview?.id === id &&
      savedReview.revision >= snapshot.savedReview.revision
    ) {
      const changed = savedReview.revision > snapshot.savedReview.revision;
      // An unchanged review keeps its object, so the views do not render again.
      if (!changed && JSON.stringify(savedReview) === JSON.stringify(snapshot.savedReview)) return;
      update({ savedReview });
      if (changed && snapshot.review) await loadNotes(snapshot.review.id, reviewGeneration);
    }
  }
  let savedRefresh: Promise<void> | undefined;
  const refreshSavedOnFocus = () => {
    if (disposed || suspended || !snapshot.savedReview || savedRefresh) return;
    savedRefresh = refreshSavedMetadata()
      .catch(() => {})
      .finally(() => {
        savedRefresh = undefined;
      });
  };
  const refreshSavedOnVisibility = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible")
      refreshSavedOnFocus();
  };

  async function loadNotes(reviewId: string, generation: number): Promise<void> {
    const source = notesSourceFor(reviewId);
    try {
      const notes = await api.json(
        savedNoteUrl(reviewId) ?? `/api/notes?${query({ reviewId })}`,
        notesSchema,
        {
          signal: reviewAbort?.signal,
        },
      );
      if (
        !isCurrent(generation) ||
        snapshot.review?.id !== reviewId ||
        notesSourceFor(reviewId) !== source
      )
        return;
      if (notes.reviewId !== reviewId) throw new Error("Notes belong to a different review.");
      const queue = noteQueues.get(noteQueueKey(reviewId));
      if (queue) {
        if (!queue.pending.length && notes.revision >= queue.authoritative.revision)
          queue.authoritative = notes;
        publishNotes(queue);
      } else {
        if (
          notesSource === source &&
          snapshot.notes?.reviewId === notes.reviewId &&
          snapshot.notes.revision > notes.revision
        )
          return;
        notesSource = source;
        update({
          notes,
          notesError: noteWriteRecovery,
          semantic: snapshot.semantic ? projectAuthoritativeNotes(snapshot.semantic, notes) : null,
        });
      }
    } catch (error) {
      if (isCurrent(generation) && snapshot.review?.id === reviewId)
        update({ notesError: message(error) });
    }
  }

  function publishReview(
    entry: CachedReview,
    generation: number,
    metrics: NonNullable<ReviewControllerSnapshot["metrics"]>,
  ) {
    if (!isCurrent(generation)) return;
    const oldSemantic = snapshot.semantic;
    const semantic = oldSemantic
      ? reduceReviewState(oldSemantic, { type: "document/reconcile", document: entry.document })
      : createInitialReviewState(entry.document, { showAgentNotes: true });
    // Notes are scoped to the authoritative review ID. Never show another commit's notes.
    const sameReview = snapshot.review?.id === entry.response.id;
    let reconciled = sameReview
      ? semantic
      : { ...semantic, userNotes: [], liveNotes: [], draftNote: null };
    // Pierre hydrates partial metadata in place. Keep renderer-owned metadata separate
    // from the canonical entries whose retained size is measured by the review LRU.
    // Re-selecting the same review must retain the exact metadata objects.
    // Pierre compares prepared and rendered layouts by object identity, even
    // when their cache keys match. Replacing these during highlighting races
    // with its existing render cache and can fail finalizeRender.
    const files = sameReview
      ? snapshot.files
      : entry.files.map((file) => ({
          ...file,
          metadata: file.metadata ? structuredClone(file.metadata) : null,
        }));
    const visibleFiles = filtered(files, snapshot.filter);
    const selectedFileId =
      visibleFiles.find((file) => file.path === restoreFilePath)?.id ??
      (visibleFiles.some((file) => file.id === snapshot.selectedFileId)
        ? snapshot.selectedFileId
        : firstFile(visibleFiles));
    restoreFilePath = null;
    if (reconciled.filter !== snapshot.filter)
      reconciled = reduceReviewState(reconciled, { type: "filter/set", filter: snapshot.filter });
    if (selectedFileId && reconciled.selection.fileKey !== selectedFileId)
      reconciled = reduceReviewState(reconciled, {
        type: "selection/select",
        fileKey: selectedFileId,
        hunkIndex: 0,
        reveal: { anchor: "none", scrollToNote: false },
      });
    update({
      review: entry.response,
      files,
      visibleFiles,
      selectedFileId,
      semantic: reconciled,
      notes:
        sameReview && notesSource === notesSourceFor(entry.response.id) ? snapshot.notes : null,
      notesError: noteWriteRecovery,
      status: "ready",
      error: null,
      metrics,
    });
    void loadNotes(entry.response.id, generation);
  }

  /** `quiet` refreshes the shown comparison in the background: the review stays
   * ready and changes once, when the new one arrives. Live updates use it, so
   * an edit in the worktree does not flash the loading bar or the toolbar. */
  async function selectComparison(
    comparison: Comparison,
    force = false,
    quiet = false,
  ): Promise<void> {
    const repo = snapshot.session?.repository.path;
    if (!repo || disposed) return;
    if (
      snapshot.session?.repository.git === false &&
      comparison.kind !== "patch" &&
      comparison.kind !== "files"
    ) {
      update({ error: "Git comparisons are not available for this input." });
      return;
    }
    if (snapshot.historyRef && ["working", "staged", "unstaged"].includes(comparison.kind)) {
      update({
        error: "This branch has no worktree. Choose a worktree tab to review working changes.",
      });
      return;
    }
    const background =
      quiet &&
      !snapshot.savedView &&
      snapshot.status === "ready" &&
      !!snapshot.review &&
      comparisonKey(snapshot.comparison) === comparisonKey(comparison);
    if (snapshot.savedView || snapshot.inReview !== reviewSide)
      update({ savedView: false, savedSince: null, inReview: reviewSide });
    const generation = ++reviewGeneration;
    reviewAbort?.abort();
    reviewAbort = new AbortController();
    cancelSources();
    const key = JSON.stringify([repo, comparisonKey(comparison)]);
    const last =
      !force &&
      !background &&
      lastLive?.key === key &&
      snapshot.review?.id !== lastLive.entry.response.id
        ? lastLive.entry
        : undefined;
    if (!background && !last) update({ comparison, status: "loading", error: null });
    const cached = !force && immutableComparison(comparison) ? reviewCache.get(key) : undefined;
    if (cached) {
      publishReview(cached, generation, { requestMs: 0, parseMs: 0, cacheHit: true });
      readAhead(comparison);
      return;
    }
    if (last) {
      update({ comparison, error: null });
      publishReview(last, generation, { requestMs: 0, parseMs: 0, cacheHit: true });
      readAhead(comparison);
    }
    const start = performance.now();
    try {
      const response = await api.json("/api/review", reviewSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo, comparison }),
        signal: reviewAbort.signal,
      });
      if (!isCurrent(generation)) return;
      if (
        response.repo !== repo ||
        comparisonKey(response.comparison) !== comparisonKey(comparison)
      ) {
        console.error("Comparison response mismatch", {
          requested: { repo, comparison },
          received: { repo: response.repo, comparison: response.comparison },
        });
        throw new Error(
          "The server returned a different comparison. Restart the server and reload this page if you have just updated the app.",
        );
      }
      // A review id names its content, so the same id means nothing changed.
      if ((background || last) && response.id === snapshot.review?.id) return;
      const parseStart = performance.now();
      const parsed = await parse(response.patch);
      if (!isCurrent(generation)) return;
      const { files, document } = projectResponse(response, parsed);
      const entry = { response, files, document };
      const bytes = estimateRetainedBytes(entry);
      if (immutableComparison(comparison)) reviewCache.set(key, entry, bytes);
      else lastLive = bytes <= reviewCache.maxBytes / 3 ? { key, entry } : undefined;
      publishReview(entry, generation, {
        requestMs: parseStart - start,
        parseMs: performance.now() - parseStart,
        cacheHit: false,
      });
      readAhead(comparison);
      void loadBranchCommits(response);
    } catch (error) {
      if (waitsForMed(error) && !immutableComparison(comparison)) return;
      if (isCurrent(generation)) update({ status: "error", error: message(error) });
    }
  }

  /** After a diff shows: reads ahead the commits listed beside it. */
  function readAhead(comparison: Comparison) {
    if (!reviewSide) prefetchChangesCommits();
    else if (comparison.kind === "commit") prefetchIterations();
  }

  let commitsAbort: AbortController | undefined;
  let commitsKey: string | undefined;
  /** Reads the commits of the branch whose changes show, once for each head.
   * A thread whose Review covers a range lists that range's commits instead,
   * so it reads none. A commit picked from the list keeps the list. */
  async function loadBranchCommits(response: ReviewResponse) {
    const { repo, comparison, base, headCommit: head } = response;
    if (comparison.kind === "commit") return;
    if (comparison.kind !== "working" || !comparison.base || !head || head === base) {
      commitsAbort?.abort();
      commitsKey = undefined;
      if (snapshot.branchCommits) update({ branchCommits: null });
      return;
    }
    const key = JSON.stringify([repo, base, head]);
    if (commitsKey === key || reviewRange(snapshot)) return;
    commitsKey = key;
    commitsAbort?.abort();
    const abort = (commitsAbort = new AbortController());
    try {
      const { commits, more } = await api.json(
        `/api/commits?${query({ repo, base, head })}`,
        branchCommitsSchema,
        { signal: abort.signal },
      );
      if (abort.signal.aborted || snapshot.session?.repository.path !== repo) return;
      update({ branchCommits: { repo, base, head, commits, more } });
      prefetchChangesCommits();
    } catch {
      // Changes show without the list, and the next head reads it again.
    }
  }

  async function loadBranches(refreshSession = false): Promise<void> {
    const repo = snapshot.session?.repository.path;
    if (!repo || snapshot.session?.repository.git === false || disposed) return;
    const generation = ++branchGeneration;
    branchAbort?.abort();
    branchAbort = new AbortController();
    try {
      const branches = await api.json(`/api/branches?${query({ repo })}`, branchesSchema, {
        signal: branchAbort.signal,
      });
      const session = refreshSession
        ? await api.json(`/api/session?${query({ repo })}`, sessionSchema, {
            signal: branchAbort.signal,
          })
        : null;
      if (!disposed && generation === branchGeneration) {
        if (
          !snapshot.branchesError &&
          JSON.stringify(branches) === JSON.stringify(snapshot.branches) &&
          (!session || JSON.stringify(session) === JSON.stringify(snapshot.session))
        )
          return;
        update({
          repositories: snapshot.repositories.map((repository) =>
            repository.id === snapshot.activeRepositoryId
              ? { ...repository, branches, worktrees: session?.worktrees ?? repository.worktrees }
              : repository,
          ),
          branches,
          branchesError: null,
          ...(session
            ? {
                session,
                ...(!snapshot.historyRef
                  ? {
                      activeBranch:
                        session.repository.branch === "Detached HEAD"
                          ? null
                          : session.repository.branch,
                    }
                  : {}),
              }
            : {}),
        });
      }
    } catch (error) {
      if (waitsForMed(error)) return;
      if (!disposed && generation === branchGeneration) update({ branchesError: message(error) });
    }
  }
  async function publishRepositories(repositories: RegisteredRepository[]) {
    const removedIds = new Set(
      snapshot.repositories
        .filter((previous) => !repositories.some((repository) => repository.id === previous.id))
        .map((repository) => repository.id),
    );
    const removedActive =
      snapshot.activeRepositoryId !== null &&
      !repositories.some((repository) => repository.id === snapshot.activeRepositoryId);
    if (removedIds.size) {
      for (const [key, entry] of navigation)
        if (entry.repositoryId && removedIds.has(entry.repositoryId)) navigation.delete(key);
      reviewCache.clear();
      lastLive = undefined;
    }
    if (removedActive) {
      activeTarget = undefined;
      activeTargetRepositoryId = null;
    }
    update({
      repositories,
      branches:
        repositories.find((repository) => repository.id === snapshot.activeRepositoryId)
          ?.branches ?? [],
      branchesError: null,
    });
    if (
      (removedActive || snapshot.activeRepositoryId === null) &&
      snapshot.savedView &&
      snapshot.savedReview &&
      snapshot.savedTargetId
    ) {
      await selectSavedTarget(snapshot.savedTargetId);
      return;
    }
    if (removedActive || snapshot.activeRepositoryId === null) {
      const nextRepository = repositories[0];
      if (nextRepository) await openWorkspace(nextRepository.path, undefined, nextRepository.id);
      else clearWorkspace();
    }
  }

  async function refreshRepositories(): Promise<void> {
    if (disposed) return;
    // Older servers and non-Git inputs expose only the original session endpoint.
    if (!hasRepositoryCatalogue) return loadBranches(true);
    const generation = ++catalogueGeneration;
    catalogueAbort?.abort();
    catalogueAbort = new AbortController();
    try {
      const result = await api.json("/api/repositories", repositoriesSchema, {
        signal: catalogueAbort.signal,
      });
      if (!disposed && generation === catalogueGeneration)
        await publishRepositories(result.repositories);
    } catch (error) {
      if (!disposed && generation === catalogueGeneration) {
        update({ branchesError: message(error) });
        throw error;
      }
    }
  }

  // Serialize writes: a delayed registration response must not restore a removed entry.
  let registryWrite = Promise.resolve();
  function mutateRepositories(init: RequestInit, id?: string): Promise<void> {
    const next = registryWrite
      .catch(() => {})
      .then(async () => {
        if (disposed) return;
        ++catalogueGeneration;
        catalogueAbort?.abort();
        const result = await api.json(
          `/api/repositories${id ? `?${query({ id })}` : ""}`,
          repositoriesSchema,
          init,
        );
        if (disposed) return;
        ++catalogueGeneration;
        catalogueAbort?.abort();
        hasRepositoryCatalogue = true;
        await publishRepositories(result.repositories);
      });
    registryWrite = next;
    return next;
  }
  function addRepository(path: string): Promise<void> {
    return mutateRepositories({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
  }
  function removeRepository(id: string): Promise<void> {
    return mutateRepositories({ method: "DELETE" }, id);
  }

  function clearWorkspace() {
    ++workspaceGeneration;
    ++branchGeneration;
    ++reviewGeneration;
    sessionAbort?.abort();
    branchAbort?.abort();
    reviewAbort?.abort();
    cancelSources();
    stopEvents();
    sourceCache.clear();
    activeTarget = undefined;
    activeTargetRepositoryId = null;
    restoreFilePath = null;
    update({
      session: null,
      activeRepositoryId: null,
      activeBranch: null,
      historyRef: null,
      branches: [],
      branchesError: null,
      review: null,
      files: [],
      visibleFiles: [],
      semantic: null,
      notes: null,
      notesError: noteWriteRecovery,
      comparison: { kind: "working" },
      filter: "",
      selectedFileId: null,
      status: "idle",
      error: null,
      connection: "closed",
      metrics: null,
      sourceRevision: snapshot.sourceRevision + 1,
    });
  }

  async function refresh(): Promise<void> {
    if (snapshot.savedView && snapshot.savedTargetId)
      return selectSavedTarget(snapshot.savedTargetId);
    update({ sourceRevision: snapshot.sourceRevision + 1 });
    await Promise.all([selectComparison(snapshot.comparison, true), loadBranches(true)]);
  }

  function stopEvents() {
    eventAbort?.abort();
    eventAbort = undefined;
    clearTimeout(eventTimer);
    clearTimeout(refreshTimer);
    pendingGitChanged = false;
  }

  /** A live load that Med did not answer, as in a restart, keeps what the
   * page shows: the event stream reconciles when it connects again. */
  function waitsForMed(error: unknown) {
    return unanswered(error) && options.events !== false;
  }

  /** Reload what live updates would have changed: sources, branches (only when
   * Git metadata changed), and a mutable comparison. */
  function reconcile(gitChanged = true) {
    update({ sourceRevision: snapshot.sourceRevision + 1 });
    if (gitChanged) void loadBranches(true);
    if (snapshot.savedView) void checkDrift();
    else if (!immutableComparison(snapshot.comparison))
      void selectComparison(snapshot.comparison, true, true);
  }

  let driftAbort: AbortController | undefined;
  // The diff that loads next is the Review's (a version, or a commit of its
  // range), not the checkout's live Changes.
  let reviewSide = false;
  /** The version that the next saved view shows changes since (showSince). */
  let sinceChoice: number | null = null;
  // The live comparison that the reader chose last, which Changes shows again,
  // and the one before a commit picked beside them, which All changes shows.
  let liveChoice: Comparison | null = null;
  let choiceBeforeCommit: Comparison | null = null;
  /** Changes by default: the branch's changes on a branch other than its
   * base, and the working changes on the base. */
  const defaultChanges = (): Comparison => {
    const repository = snapshot.repositories.find(
      (entry) => entry.id === snapshot.activeRepositoryId,
    );
    const path = snapshot.session?.repository.path;
    const base = changesBase(repository, snapshot.session?.repository.branch, ownBase(path));
    return base ? { kind: "working", base } : { kind: "working" };
  };
  /** Where the thread's agent works now, as its workspace said last. The
   * agent's moves do not move what the thread shows. */
  let place = options.thread;
  /** Where the thread's view started: the agent's checkout then. */
  let origin = options.thread?.path;
  /** The checkout or branch that the reader chose for the thread to show.
   * Its Changes are that place's, until a review shows again. */
  let view: { path: string; branch?: Branch } | undefined;
  /** The Changes of the review on screen: the live checkout of the
   * comparison that shows, else of its current version's first. None with
   * no review, or when no checkout has its code: Changes are the thread's. */
  const ownChanges = (repositories = snapshot.repositories) =>
    reviewChanges(repositories, changesTarget(snapshot.savedReview, snapshot.savedTargetId));
  /** Says whether the reader's choice is apart from the review on screen.
   * The review's own checkout is not; with no review, neither is the place
   * where the view started. A branch that Git shows with no checkout is. */
  const settle = () => {
    const home = ownChanges()?.path ?? (snapshot.savedReview ? undefined : origin);
    const apart =
      !!view &&
      (!!snapshot.savedReview || !!options.thread) &&
      (!!view.branch || view.path !== home);
    if (snapshot.apart !== apart) update({ apart });
  };
  /** Keeps the reader's choice of what the thread shows. */
  const choose = (next: typeof view) => {
    view = next;
    liveChoice = choiceBeforeCommit = null;
    settle();
  };
  /** The base that Changes of the checkout at `path` start from, when one is
   * chosen: the reader's, for the thread's own checkout; else the base that
   * the review on screen names, for its checkout. */
  const ownBase = (path: string | undefined, repositories = snapshot.repositories) => {
    if (place?.base && place.path === path) return place.base;
    const own = ownChanges(repositories);
    return own && own.path === path ? own.base : undefined;
  };
  /** Saves the base of the thread's Changes; none for the repository's usual one. */
  async function saveBase(base: string | undefined) {
    if (!place) return;
    place = { ...place, base };
    await api.json(`/api/threads/${encodeURIComponent(place.id)}/base`, z.unknown(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base: base ?? null }),
    });
  }
  /** Reads the thread's comments on files. */
  async function loadFileComments() {
    if (!place) return;
    const { comments } = await api.json(
      `/api/threads/${encodeURIComponent(place.id)}/file-comments`,
      z.object({ comments: z.array(fileCommentSchema) }),
    );
    if (!disposed) update({ fileComments: comments });
  }
  /** Whether the checkout of the latest captured target changed after its
   * capture. The answer shows as `savedDrift`; a failed check shows nothing. */
  async function checkDrift() {
    driftAbort?.abort();
    const saved = snapshot.savedReview;
    const latest = new Set(
      saved?.iterations?.at(-1)?.targetIds ??
        saved?.targets.filter((target) => !target.commentReviewId).map((target) => target.id),
    );
    const target = saved?.targets.find(
      (entry) =>
        entry.captured && latest.has(entry.id) && entry.repo === snapshot.session?.repository.path,
    );
    if (!saved || !target || !snapshot.savedView) {
      if (snapshot.savedDrift) update({ savedDrift: null });
      return;
    }
    const abort = new AbortController();
    driftAbort = abort;
    const generation = workspaceGeneration;
    const selected = snapshot.savedTargetId;
    try {
      const { changed } = await api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/targets/${encodeURIComponent(target.id)}/drift`,
        driftSchema,
        { signal: abort.signal },
      );
      if (
        abort.signal.aborted ||
        disposed ||
        generation !== workspaceGeneration ||
        !snapshot.savedView ||
        snapshot.savedReview?.id !== saved.id ||
        snapshot.savedTargetId !== selected
      )
        return;
      const next = changed ? target.id : null;
      if (snapshot.savedDrift !== next) update({ savedDrift: next });
    } catch {
      /* The check runs again with the next change. */
    }
  }

  function startEvents() {
    stopEvents();
    if (options.events === false || disposed || suspended) return;
    const workspace = workspaceGeneration;
    const repo = snapshot.session?.repository.path;
    let connections = 0;
    const connect = async () => {
      if (disposed || workspace !== workspaceGeneration) return;
      const abort = new AbortController();
      eventAbort = abort;
      // A workspace that resumes keeps "Live" while its stream reconnects; a
      // failed reconnect still reports itself below.
      const next = reconnectDelay > 500 ? "reconnecting" : "connecting";
      if (!(next === "connecting" && snapshot.connection === "connected"))
        update({ connection: next });
      try {
        const response = await api.stream(
          `/api/events?${query({ repo: repo ?? "" })}`,
          abort.signal,
        );
        if (!response.ok || !response.body)
          throw new HttpError("Live updates are unavailable.", response.status);
        if (disposed || workspace !== workspaceGeneration || abort.signal.aborted) {
          await response.body.cancel();
          return;
        }
        connections += 1;
        if (snapshot.connection !== "connected") update({ connection: "connected" });
        await readServerEvents(
          response.body,
          (event) => {
            if (workspace !== workspaceGeneration || disposed) return;
            let raw: unknown;
            try {
              raw = JSON.parse(event.data);
            } catch {
              return;
            }
            const result = eventSchema.safeParse(raw);
            if (!result.success || result.data.repo !== repo) return;
            const notice = result.data;
            // Reconnect always reconciles: events may have been missed while
            // disconnected. A stream after `resume()` reconciles only when the
            // checkout's revision changed while the workspace was hidden.
            const seen = eventRevision?.workspace === workspace ? eventRevision.value : undefined;
            const needsRefresh =
              notice.type === "changed" ||
              connections > 1 ||
              (seen !== undefined && seen !== notice.revision);
            eventRevision = { workspace, value: notice.revision };
            reconnectDelay = 500;
            if (needsRefresh) {
              const gitChanged = notice.type !== "changed" || notice.gitChanged !== false;
              if (gitChanged) pendingGitChanged = true;
              clearTimeout(refreshTimer);
              refreshPending = true;
              refreshTimer = setTimeout(() => {
                refreshPending = false;
                const hadGitChange = pendingGitChanged;
                pendingGitChanged = false;
                reconcile(hadGitChange);
              }, 100);
            }
          },
          abort.signal,
        );
      } catch (error) {
        if (disposed || workspace !== workspaceGeneration || abort.signal.aborted) return;
        if (error instanceof HttpError && error.status === 403 && hasRepositoryCatalogue) {
          // Another client may have removed this repository while its event stream was open.
          try {
            await refreshRepositories();
          } catch (refreshError) {
            if (disposed || workspace !== workspaceGeneration) return;
            update({ connection: "closed", error: message(refreshError) });
            return;
          }
          if (disposed || workspace !== workspaceGeneration) return;
          update({
            connection: "closed",
            error: "Live updates are unavailable for this repository.",
          });
          return;
        }
        if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
          update({
            connection: "closed",
            error:
              error.status === 401
                ? "The session token has expired. Open the address shown by the server."
                : "Live updates are unavailable for this repository.",
          });
          return;
        }
      }
      if (disposed || workspace !== workspaceGeneration || abort.signal.aborted) return;
      update({ connection: "reconnecting" });
      eventTimer = setTimeout(() => {
        void connect();
      }, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 10_000);
    };
    void connect();
  }

  async function openWorkspace(
    path?: string,
    branch?: Branch,
    repositoryId?: string,
    savedTarget?: SavedReviewTarget,
  ): Promise<void> {
    if (disposed) return;
    const kept =
      savedTarget &&
      leading?.target.id === savedTarget.id &&
      leading.generation === reviewGeneration
        ? leading
        : undefined;
    leading = null;
    rememberTarget();
    const generation = ++workspaceGeneration;
    const catalogueVersion = catalogueGeneration;
    ++branchGeneration;
    branchAbort?.abort();
    if (!kept) {
      ++reviewGeneration;
      reviewAbort?.abort();
    }
    sessionAbort?.abort();
    sessionAbort = new AbortController();
    commitsAbort?.abort();
    commitsKey = undefined;
    cancelSources();
    stopEvents();
    sourceCache.clear();
    // A kept diff's workspace is new and shows its diff; the session sets the
    // rest in one update, so the diff renders once more, not twice.
    reviewSide = Boolean(savedTarget);
    if (!savedTarget && path !== snapshot.session?.repository.path)
      liveChoice = choiceBeforeCommit = null;
    if (!kept)
      update({
        session: null,
        savedView: Boolean(savedTarget),
        inReview: Boolean(savedTarget),
        ...(savedTarget ? { savedTargetId: savedTarget.id } : {}),
        activeRepositoryId: repositoryId ?? snapshot.activeRepositoryId,
        branches: repositoryId
          ? (snapshot.repositories.find((entry) => entry.id === repositoryId)?.branches ?? [])
          : snapshot.branches,
        branchesError: null,
        activeBranch: branch?.name ?? null,
        historyRef: null,
        connection: "closed",
        sourceRevision: snapshot.sourceRevision + 1,
        status: "loading",
        error: null,
        review: null,
        branchCommits: null,
        files: [],
        visibleFiles: [],
        semantic: null,
        notes: null,
        notesError: noteWriteRecovery,
        selectedFileId: null,
        filter: "",
      });
    const early = path && presession?.repo === path ? presession.value : undefined;
    presession = null;
    try {
      const session = await (early ??
        api.json(`/api/session${path ? `?${query({ repo: path })}` : ""}`, sessionSchema, {
          signal: sessionAbort.signal,
        }));
      if (disposed || generation !== workspaceGeneration) return;
      hasRepositoryCatalogue ||= session.repositories !== undefined;
      const id =
        session.repositoryId ??
        repositoryId ??
        snapshot.activeRepositoryId ??
        session.repository.path;
      const repositories =
        (catalogueVersion === catalogueGeneration ? session.repositories : undefined) ??
        (snapshot.repositories.length
          ? snapshot.repositories
          : [
              {
                id,
                path: session.repository.path,
                name: session.repository.name,
                branches: [],
                worktrees: session.worktrees,
              },
            ]);
      const activeBranch =
        branch?.name ??
        (session.repository.branch === "Detached HEAD" ? null : session.repository.branch || null);
      activeTarget = targetKey(id, session.repository.path, activeBranch);
      activeTargetRepositoryId = id;
      const saved = navigation.get(activeTarget);
      restoreFilePath = kept ? null : (saved?.selectedFilePath ?? null);
      const branchSnapshot =
        branch && (!branch.worktreePath || session.repository.branch !== branch.name);
      // Changes start at the base on another branch: the branch's changes.
      const base = changesBase(
        repositories.find((entry) => entry.id === id),
        session.repository.branch,
        ownBase(session.repository.path, repositories),
      );
      // A branch that Git shows with no checkout: its commits since the base
      // that it left, as on its checkout; its newest commit when it is the
      // base, or at the base's commit, where it has none of its own.
      const repository = repositories.find((entry) => entry.id === id);
      const baseBranch =
        branch && branchSnapshot ? changesBase(repository, branch.name) : undefined;
      const snapshotBase =
        baseBranch &&
        repository?.branches.find((entry) => entry.name === baseBranch)?.head !== branch?.head
          ? baseBranch
          : undefined;
      const initialComparison: Comparison = branchSnapshot
        ? snapshotBase
          ? { kind: "range" as const, base: snapshotBase, head: branch.head, mergeBase: true }
          : { kind: "commit" as const, commit: branch.head }
        : ((!path && !branch ? session.initialComparison : undefined) ?? {
            kind: "working" as const,
            ...(base ? { base } : {}),
          });
      const comparison =
        savedTarget?.comparison ??
        (saved &&
        !(branchSnapshot && ["working", "staged", "unstaged"].includes(saved.comparison.kind))
          ? saved.comparison
          : initialComparison);
      update({
        session,
        repositories,
        activeRepositoryId: id,
        branches: repositories.find((entry) => entry.id === id)?.branches ?? [],
        // A kept diff can be on screen, with its own file and filter.
        ...(kept
          ? {}
          : {
              comparison,
              filter: saved?.filter ?? "",
              selectedFileId: saved?.selectedFileId ?? null,
            }),
        activeBranch,
        historyRef: branchSnapshot ? `refs/heads/${branch.name}` : null,
      });
      startEvents();
      const tasks: Promise<unknown>[] = [
        // A kept diff that failed loads again, unless another one took its place.
        kept
          ? kept.load.then(
              (shown) =>
                shown || kept.generation !== reviewGeneration || loadSavedTarget(kept.target),
            )
          : savedTarget
            ? loadSavedTarget(savedTarget)
            : selectComparison(comparison),
      ];
      // `/api/session` already refreshed this repository's branches; only run
      // `/api/branches` when the session response did not populate them.
      if (!session.repositories?.length) tasks.push(loadBranches());
      await Promise.all(tasks);
      // Opening a checkout (including a fallback worktree) owns its own
      // generation. A guard from before openWorkspace would always be stale.
      if (savedTarget) await finishSavedSelection(savedTarget.id, generation);
    } catch (error) {
      if (disposed || generation !== workspaceGeneration) return;
      if (savedTarget && path) {
        // A linked worktree can disappear after discovery. Recheck the family and
        // use its surviving checkout for navigation; the saved diff stays unchanged.
        try {
          const result = await api.json("/api/repositories", repositoriesSchema, {
            signal: sessionAbort.signal,
          });
          if (disposed || generation !== workspaceGeneration) return;
          const surviving = result.repositories.find(
            (entry) => entry.id === savedTarget.repositoryId,
          );
          update({ repositories: result.repositories });
          const place = surviving && reviewPlace(surviving, savedTarget);
          if (surviving && place && place.checkout !== path) {
            await openWorkspace(place.checkout, place.branch, surviving.id, savedTarget);
            return;
          }
        } catch {
          if (disposed || generation !== workspaceGeneration) return;
        }
      }
      // An empty registry has no default session. Its catalogue remains available
      // so a fresh browser can show the normal Add repository action.
      if (!path && error instanceof HttpError && error.status === 403) {
        try {
          const result = await api.json("/api/repositories", repositoriesSchema, {
            signal: sessionAbort.signal,
          });
          if (disposed || generation !== workspaceGeneration) return;
          hasRepositoryCatalogue = true;
          await publishRepositories(result.repositories);
          return;
        } catch (catalogueError) {
          if (disposed || generation !== workspaceGeneration) return;
          update({ status: "error", error: message(catalogueError) });
          return;
        }
      }
      // A kept diff stops, so the error stays on screen.
      ++reviewGeneration;
      reviewAbort?.abort();
      update({
        status: "error",
        error:
          savedReviewId && error instanceof HttpError && error.status === 401
            ? "Open the launch link shown by med to authorize this browser, then return to this review link."
            : message(error),
      });
    }
  }

  async function fetchSavedTarget(
    reviewId: string,
    targetId: string,
    signal: AbortSignal,
    /** Background work parses only while it still may. */
    mayParse = () => true,
    since: number | null = null,
  ) {
    const start = performance.now();
    const path = `/api/reviews/${encodeURIComponent(reviewId)}/targets/${encodeURIComponent(targetId)}/review${since ? `?${query({ since: String(since) })}` : ""}`;
    const response = await readWarm(fetcher, path, () => api.json(path, reviewSchema, { signal }));
    if (!mayParse()) throw new DOMException("A review load needs the parser.", "AbortError");
    const parseStart = performance.now();
    const parsed = await parse(response.patch);
    return {
      response,
      parsed,
      requestMs: parseStart - start,
      parseMs: performance.now() - parseStart,
    };
  }

  /** A target's diff, checked against the target it was saved as. */
  async function fetchSavedEntry(
    reviewId: string,
    target: SavedReviewTarget,
    work: ReturnType<typeof fetchSavedTarget>,
    since: number | null = null,
  ) {
    const { response, parsed, requestMs, parseMs } = await work;
    if (
      response.repo !== target.repo ||
      response.base !== target.base ||
      response.head !== target.head ||
      comparisonKey(response.comparison) !== comparisonKey(target.comparison)
    )
      throw new Error("The saved comparison does not match this review target.");
    const { files, document } = projectResponse(response, parsed);
    const entry: CachedReview = { response, files, document };
    // A saved target never changes, so its diff can show again without a read.
    reviewCache.set(savedKey(reviewId, target.id, since), entry, estimateRetainedBytes(entry));
    return { entry, requestMs, parseMs };
  }

  // Other iterations load one at a time while the review is idle, so choosing
  // one in the brief shows it at once, and then the shown range's commits, so
  // a commit picked beside the diff shows at once too. A load that the
  // reviewer starts stops this one, because the parser keeps only the latest
  // request.
  let iterationAbort: AbortController | undefined;
  function prefetchIterations() {
    iterationAbort?.abort();
    const saved = snapshot.savedReview;
    const repo = snapshot.session?.repository.path;
    const commits = rangeCommitsAhead(
      saved?.targets.find((entry) => entry.id === snapshot.savedTargetId)?.commits,
    );
    if (!saved || (!saved.iterations?.length && !commits.length) || suspended || disposed) return;
    const abort = new AbortController();
    iterationAbort = abort;
    const targets = (saved.iterations ?? [])
      .toReversed()
      .slice(0, 6)
      .flatMap((iteration) => saved.targets.filter((entry) => entry.id === iteration.targetIds[0]));
    void (async () => {
      for (const target of targets) {
        await idle();
        const ready = () =>
          !abort.signal.aborted &&
          !suspended &&
          snapshot.status === "ready" &&
          snapshot.savedReview?.id === saved.id;
        if (!ready()) return;
        if (target.id === snapshot.savedTargetId || reviewCache.get(savedKey(saved.id, target.id)))
          continue;
        try {
          await fetchSavedEntry(
            saved.id,
            target,
            fetchSavedTarget(saved.id, target.id, abort.signal, ready),
          );
        } catch {
          return;
        }
      }
      if (repo)
        await readCommitsAhead(
          repo,
          commits,
          abort.signal,
          () =>
            !abort.signal.aborted &&
            !suspended &&
            snapshot.status === "ready" &&
            snapshot.savedReview?.id === saved.id &&
            snapshot.session?.repository.path === repo,
        );
    })();
  }

  /** Reads ahead the commits listed beside live Changes, as prefetchIterations
   * does for a Review's range. */
  function prefetchChangesCommits() {
    const repo = snapshot.session?.repository.path;
    const commits = rangeCommitsAhead(changesCommits(snapshot)?.commits).filter(
      (commit) =>
        !reviewCache.get(JSON.stringify([repo, comparisonKey({ kind: "commit", commit })])),
    );
    if (!repo || !commits.length || suspended || disposed) return;
    iterationAbort?.abort();
    const abort = new AbortController();
    iterationAbort = abort;
    void readCommitsAhead(
      repo,
      commits,
      abort.signal,
      () =>
        !abort.signal.aborted &&
        !suspended &&
        snapshot.status === "ready" &&
        !snapshot.inReview &&
        snapshot.session?.repository.path === repo,
    );
  }

  /** Reads `commits` of `repo` into the cache one at a time while the review
   * is idle, until `ready` fails. */
  async function readCommitsAhead(
    repo: string,
    commits: readonly string[],
    signal: AbortSignal,
    ready: () => boolean,
  ) {
    for (const commit of commits) {
      await idle();
      if (!ready()) return;
      try {
        await prefetchCommit(repo, commit, signal, ready);
      } catch {
        return;
      }
    }
  }

  /** The range's commits to read ahead: those after the one that shows, then
   * those before it, at most ten. A range of one commit has none to pick. */
  function rangeCommitsAhead(commits: readonly SavedCommit[] | undefined): string[] {
    if (!commits || commits.length < 2) return [];
    const shown = snapshot.comparison.kind === "commit" ? snapshot.comparison.commit : null;
    const at = commits.findIndex((commit) => commit.id === shown);
    return [...commits.slice(at + 1), ...commits.slice(0, Math.max(0, at))]
      .map((commit) => commit.id)
      .slice(0, 10);
  }

  /** Reads one commit of the open checkout into the cache, as selectComparison
   * would show it. */
  async function prefetchCommit(
    repo: string,
    commit: string,
    signal: AbortSignal,
    mayParse: () => boolean,
  ) {
    const comparison: Comparison = { kind: "commit", commit };
    const key = JSON.stringify([repo, comparisonKey(comparison)]);
    if (!immutableComparison(comparison) || reviewCache.get(key)) return;
    const response = await api.json("/api/review", reviewSchema, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo, comparison }),
      signal,
    });
    if (
      response.repo !== repo ||
      comparisonKey(response.comparison) !== comparisonKey(comparison) ||
      !mayParse()
    )
      return;
    const parsed = await parse(response.patch);
    if (signal.aborted) return;
    const { files, document } = projectResponse(response, parsed);
    const entry = { response, files, document };
    reviewCache.set(key, entry, estimateRetainedBytes(entry));
  }

  /** Resolves true when the diff shows. A `quiet` load keeps its failure off
   * screen: the load after the checkout's session tries again and reports it. */
  async function loadSavedTarget(
    target: SavedReviewTarget,
    quiet = false,
    preserveCheckout = false,
  ): Promise<boolean> {
    const saved = snapshot.savedReview;
    if (!saved || disposed) return false;
    const generation = ++reviewGeneration;
    reviewAbort?.abort();
    reviewAbort = new AbortController();
    cancelSources();
    iterationAbort?.abort();
    reviewSide = true;
    // Only reset the user's chosen checkout when explicitly returning to the review's place.
    if (!preserveCheckout) view = undefined;
    const since = sinceChoice;
    update({
      savedView: true,
      ...(!preserveCheckout && { apart: false }),
      savedSince: since,
      inReview: true,
      savedTargetId: target.id,
      comparison: target.comparison,
      status: "loading",
      error: null,
    });
    const cached = reviewCache.get(savedKey(saved.id, target.id, since));
    if (cached) {
      publishReview(cached, generation, { requestMs: 0, parseMs: 0, cacheHit: true });
      prefetchIterations();
      return true;
    }
    try {
      const { entry, requestMs, parseMs } = await fetchSavedEntry(
        saved.id,
        target,
        fetchSavedTarget(saved.id, target.id, reviewAbort.signal, undefined, since).then(
          async (work) => {
            await options.lead?.();
            return work;
          },
        ),
        since,
      );
      if (!isCurrent(generation)) return false;
      publishReview(entry, generation, { requestMs, parseMs, cacheHit: false });
      prefetchIterations();
      return true;
    } catch (error) {
      if (isCurrent(generation) && !quiet) update({ status: "error", error: message(error) });
      return false;
    }
  }

  async function finishSavedSelection(id: string, generation: number) {
    const current = () =>
      !disposed &&
      workspaceGeneration === generation &&
      snapshot.savedView &&
      snapshot.savedTargetId === id;
    if (current() && performance.now() - savedReadAt > SAVED_FRESH_MS)
      await refreshSavedMetadata().catch(() => {});
    if (current()) void checkDrift();
  }

  async function selectSavedTarget(id: string, preserveCheckout = false): Promise<void> {
    const target = snapshot.savedReview?.targets.find((entry) => entry.id === id);
    if (!target || disposed) return;
    const gen = workspaceGeneration;
    // When the user explicitly switched repo/branch (`view`) and clicks the Review
    // tab, show the saved review read-only WITHOUT teleporting their repo/branch
    // switcher back to the old branch.
    if (preserveCheckout && view) {
      await loadSavedTarget(target, false, true);
      return finishSavedSelection(id, gen);
    }
    // A review leads from the moment it is explicitly chosen, before its checkout loads.
    if (view) choose(undefined);
    // A thread's new worktree can be newer than the repository list that the
    // page read; read it again before the review falls back to the main checkout.
    const knows = (list: RegisteredRepository[]) =>
      list.some(
        (entry) =>
          entry.id === target.repositoryId &&
          (entry.path === target.repo || entry.worktrees.some((tree) => tree.path === target.repo)),
      );
    if (!knows(snapshot.repositories)) {
      const result = await api.json("/api/repositories", repositoriesSchema).catch(() => undefined);
      if (disposed || workspaceGeneration !== gen) return;
      if (result) update({ repositories: result.repositories });
    }
    const repository = snapshot.repositories.find((entry) => entry.id === target.repositoryId);
    if (!repository) {
      clearWorkspace();
      update({
        savedTargetId: id,
        savedView: true,
        status: "error",
        error: `Repository unavailable: Med doesn't have ${target.repo} in Sources. Add it to open this review.`,
      });
      return;
    }
    // The workspace moves to where the review's code is now, as its branch,
    // so its files are the ones a click opens.
    const { checkout, branch } = reviewPlace(repository, target);
    // Another iteration in the same place, or the Review after its Changes,
    // keeps the session, history, and open files; only the comparison loads,
    // so the view never goes blank and the checkout's file list stays.
    const current = snapshot.savedReview?.targets.find(
      (entry) => entry.id === snapshot.savedTargetId,
    );
    if (
      current &&
      snapshot.session?.repository.path === checkout &&
      snapshot.activeRepositoryId === target.repositoryId &&
      (!branch || snapshot.activeBranch === branch.name)
    ) {
      await loadSavedTarget(target);
      return finishSavedSelection(id, gen);
    }
    await openWorkspace(checkout, branch, target.repositoryId, target);
  }

  function preloadSources(path: string) {
    if (disposed || suspended || !snapshot.review || snapshot.status !== "ready") return;
    if (!snapshot.files.some((file) => file.path === path)) return;
    const key = JSON.stringify([snapshot.review.id, path]);
    const cached = sourceCache.get(key);
    if (cached) return Promise.resolve(cached);
    if (sourceRequests.has(key) || sourceRequests.size >= 2) return;
    const read = loadSources(path, true);
    read.catch(() => {});
    return read;
  }

  async function loadSources(path: string, ahead = false): Promise<SourceResponse> {
    const review = snapshot.review;
    if (!review || snapshot.status !== "ready")
      throw new Error("Wait for the current review to load.");
    if (!snapshot.files.some((file) => file.path === path))
      throw new Error("This file is not in the current review.");
    const generation = reviewGeneration;
    const key = JSON.stringify([review.id, path]);
    const file = snapshot.files.find((entry) => entry.path === path)!;
    const setSourceStatus = (
      status: { kind: "loading" } | { kind: "loaded"; text: string } | { kind: "error" },
    ) => {
      if (isCurrent(generation) && snapshot.semantic)
        update({
          semantic: reduceReviewState(snapshot.semantic, {
            type: "expansion/set-source-status",
            fileKey: file.id,
            status,
          }),
        });
    };
    const cached = sourceCache.get(key);
    if (cached) {
      setSourceStatus({ kind: "loaded", text: file.info.status === "D" ? cached.old : cached.new });
      return cached;
    }
    const pending = sourceRequests.get(key);
    if (pending) {
      // A read ahead that the reader now waits for reports as theirs.
      if (pending.ahead && !ahead) {
        pending.ahead = false;
        setSourceStatus({ kind: "loading" });
      }
      return pending.promise;
    }
    if (sourceRequests.size >= 4)
      throw new Error("Four files are loading. Wait before expanding another file.");
    const abort = new AbortController();
    const entry = { abort, promise: undefined as unknown as Promise<SourceResponse>, ahead };
    if (!ahead) setSourceStatus({ kind: "loading" });
    const promise = api
      .json(
        savedTargetUrl()
          ? `${savedTargetUrl()}/source?${query({ path, ...(snapshot.savedSince && { since: String(snapshot.savedSince) }) })}`
          : `/api/source?${query({ reviewId: review.id, path })}`,
        sourceSchema,
        {
          signal: abort.signal,
        },
      )
      .then((source) => {
        if (!isCurrent(generation)) throw new DOMException("The review changed.", "AbortError");
        if (source.reviewId !== review.id || source.path !== path)
          throw new Error("The source belongs to a different file version.");
        const bytes = estimateRetainedBytes(source);
        sourceCache.set(key, source, bytes);
        if (entry.ahead) return source;
        if (bytes <= sourceCache.maxBytes)
          setSourceStatus({
            kind: "loaded",
            text: file.info.status === "D" ? source.old : source.new,
          });
        else setSourceStatus({ kind: "error" });
        return source;
      })
      .catch((error: unknown) => {
        if (!entry.ahead) setSourceStatus({ kind: "error" });
        throw error;
      })
      .finally(() => {
        if (sourceRequests.get(key)?.abort === abort) sourceRequests.delete(key);
      });
    entry.promise = promise;
    sourceRequests.set(key, entry);
    return promise;
  }

  interface NoteWrite {
    mutation: NoteMutation;
    temporaryId?: string;
    createdAt: string;
    resolve(): void;
    reject(error: unknown): void;
  }
  interface NoteQueue {
    key: string;
    url: string;
    savedId?: string;
    reviewId: string;
    authoritative: NoteState;
    pending: NoteWrite[];
    ids: Map<string, string>;
    failedIds: Set<string>;
  }
  // Keep server revisions separate from the visible projection. Each target owns its
  // revision; one write queue preserves action order and resolves temporary IDs.
  const noteQueues = new Map<string, NoteQueue>();
  const noteWrites: { queue: NoteQueue; write: NoteWrite }[] = [];
  let writingNotes = false;
  let noteWriteEpoch = 0;
  const noteIdleWaiters: (() => void)[] = [];
  const waitForNoteWrites = () =>
    writingNotes
      ? new Promise<void>((resolve) => noteIdleWaiters.push(resolve))
      : Promise.resolve();
  let temporaryNoteId = 0;
  function noteQueueKey(reviewId: string, url = savedNoteUrl() ?? "/api/notes") {
    return `${url}:${reviewId}`;
  }
  function resolvedMutation(queue: NoteQueue, mutation: NoteMutation): NoteMutation {
    const resolve = (id: string) => queue.ids.get(id) ?? id;
    return mutation.type === "add"
      ? {
          ...mutation,
          note: {
            ...mutation.note,
            ...(mutation.note.parentId ? { parentId: resolve(mutation.note.parentId) } : {}),
          },
        }
      : { ...mutation, id: resolve(mutation.id) };
  }
  function projectedNotes(queue: NoteQueue): NoteState {
    let notes = queue.authoritative.notes;
    for (const write of queue.pending) {
      const mutation = resolvedMutation(queue, write.mutation);
      if (mutation.type === "add") {
        if (mutation.note.parentId && !notes.some((note) => note.id === mutation.note.parentId))
          continue;
        notes = [
          ...notes,
          {
            ...mutation.note,
            id: write.temporaryId!,
            createdAt: write.createdAt,
            updatedAt: write.createdAt,
          },
        ];
      } else if (mutation.type === "edit") {
        notes = notes.map((note) =>
          note.id === mutation.id
            ? { ...note, text: mutation.text, updatedAt: write.createdAt }
            : note,
        );
      } else {
        const gone = reviewNoteThread(mutation.id, notes);
        notes = notes.filter((note) => !gone.has(note.id));
      }
    }
    return {
      ...queue.authoritative,
      notes,
      revision: queue.authoritative.revision + queue.pending.length,
    };
  }
  function publishNotes(queue: NoteQueue, error: string | null = snapshot.notesError) {
    if (
      disposed ||
      snapshot.review?.id !== queue.reviewId ||
      noteQueueKey(queue.reviewId) !== queue.key
    )
      return;
    const notes = projectedNotes(queue);
    notesSource = queue.url;
    update({
      notes,
      notesError: error,
      semantic: snapshot.semantic ? projectAuthoritativeNotes(snapshot.semantic, notes) : null,
    });
  }
  async function drainNoteWrites() {
    if (writingNotes) return;
    writingNotes = true;
    try {
      while (noteWrites.length) {
        const { queue, write } = noteWrites[0];
        try {
          const mutation = resolvedMutation(queue, write.mutation);
          const dependency = mutation.type === "add" ? mutation.note.parentId : mutation.id;
          if (dependency && queue.failedIds.has(dependency))
            throw new Error("The original comment was not saved. Retry that comment first.");
          const beforeIds = new Set(queue.authoritative.notes.map((note) => note.id));
          const notes = await api.json(queue.url, notesSchema, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              reviewId: queue.reviewId,
              expectedRevision: queue.authoritative.revision,
              mutation,
            }),
          });
          if (notes.reviewId !== queue.reviewId)
            throw new Error("Notes belong to a different review.");
          if (write.temporaryId && mutation.type === "add") {
            const added = notes.notes.find(
              (note) =>
                !beforeIds.has(note.id) &&
                note.path === mutation.note.path &&
                note.side === mutation.note.side &&
                note.line === mutation.note.line &&
                note.endLine === mutation.note.endLine &&
                note.text === mutation.note.text &&
                note.parentId === mutation.note.parentId,
            );
            if (added) queue.ids.set(write.temporaryId, added.id);
          }
          if (notes.revision >= queue.authoritative.revision) queue.authoritative = notes;
          queue.pending.shift();
          publishNotes(queue);
          write.resolve();
        } catch (error) {
          const previousCount = projectedNotes(queue).notes.length;
          queue.pending.shift();
          if (write.temporaryId) queue.failedIds.add(write.temporaryId);
          const nextCount = projectedNotes(queue).notes.length;
          if (queue.savedId && snapshot.savedReview?.id === queue.savedId)
            update({
              savedReview: {
                ...snapshot.savedReview,
                commentCount: Math.max(
                  0,
                  snapshot.savedReview.commentCount + nextCount - previousCount,
                ),
              },
            });
          if (error instanceof HttpError && error.status === 409) {
            try {
              const notes = await api.json(
                queue.url === "/api/notes"
                  ? `/api/notes?${query({ reviewId: queue.reviewId })}`
                  : queue.url,
                notesSchema,
              );
              if (
                notes.reviewId === queue.reviewId &&
                notes.revision >= queue.authoritative.revision
              )
                queue.authoritative = notes;
            } catch {
              /* Keep the last confirmed state if reconciliation is unavailable. */
            }
          }
          const unsavedText =
            write.mutation.type === "add"
              ? write.mutation.note.text
              : write.mutation.type === "edit"
                ? write.mutation.text
                : null;
          const failedMutation = resolvedMutation(queue, write.mutation);
          const failedPath =
            failedMutation.type === "add"
              ? failedMutation.note.path
              : queue.authoritative.notes.find((note) => note.id === failedMutation.id)?.path;
          const failure = unsavedText
            ? `Comment was not saved (${failedPath ?? queue.reviewId}). ${message(error)} Unsaved comment: ${unsavedText}`
            : message(error);
          noteWriteRecovery = noteWriteRecovery ? `${noteWriteRecovery}\n${failure}` : failure;
          publishNotes(queue, noteWriteRecovery);
          if (snapshot.review?.id !== queue.reviewId || noteQueueKey(queue.reviewId) !== queue.key)
            update({ notesError: noteWriteRecovery });
          write.reject(error);
        } finally {
          noteWrites.shift();
        }
      }
    } finally {
      writingNotes = false;
      for (const resolve of noteIdleWaiters.splice(0)) resolve();
      if (snapshot.savedReview) void refreshSavedMetadata().catch(() => {});
    }
  }
  async function mutateNote(mutation: NoteMutation): Promise<void> {
    const review = snapshot.review;
    const current = snapshot.notes;
    if (!review || !current || current.reviewId !== review.id || snapshot.status !== "ready")
      throw new Error("Wait for notes to load.");
    if (mutation.type === "remove") validateReviewNoteRemoval(mutation.id, current.notes);
    else validateReviewNoteText(mutation.type === "add" ? mutation.note.text : mutation.text);
    const url = savedNoteUrl() ?? "/api/notes";
    const key = noteQueueKey(review.id, url);
    let queue = noteQueues.get(key);
    if (!queue) {
      queue = {
        key,
        url,
        savedId: snapshot.savedReview?.id,
        reviewId: review.id,
        authoritative: current,
        pending: [],
        ids: new Map(),
        failedIds: new Set(),
      };
      noteQueues.set(key, queue);
    }
    const activeQueue = queue;
    noteWriteEpoch += 1;
    noteWriteRecovery = null;
    return new Promise<void>((resolve, reject) => {
      const write: NoteWrite = {
        mutation,
        temporaryId: mutation.type === "add" ? `optimistic-note-${++temporaryNoteId}` : undefined,
        createdAt: new Date().toISOString(),
        resolve,
        reject,
      };
      const before = projectedNotes(activeQueue).notes.length;
      activeQueue.pending.push(write);
      const delta = projectedNotes(activeQueue).notes.length - before;
      if (activeQueue.savedId && snapshot.savedReview?.id === activeQueue.savedId) {
        update({
          savedReview: {
            ...snapshot.savedReview,
            commentCount: snapshot.savedReview.commentCount + delta,
          },
        });
      }
      publishNotes(activeQueue, null);
      noteWrites.push({ queue: activeQueue, write });
      void drainNoteWrites();
    });
  }

  // An agent added an iteration or updated review metadata: invalidate any warm
  // cache, refresh `savedReview`, and advance `savedTargetId` to the latest
  // iteration unless the reader explicitly chose an earlier iteration.
  let reloadSeq = 0;
  const reloadSaved = async (event: Event) => {
    const id = (event as CustomEvent<{ id?: string }>).detail?.id;
    const before = snapshot.savedReview;
    if (disposed || !before || id !== before.id) return;
    const seq = ++reloadSeq;
    const writeEpoch = noteWriteEpoch;
    const savedPath = `/api/reviews/${encodeURIComponent(before.id)}`;
    warmed.get(fetcher)?.delete(savedPath);
    const shown = snapshot.savedTargetId;
    const wasCurrent = !shown || currentTargets(before).some((target) => target.id === shown);
    const fetched = await api.json(savedPath, savedReviewSchema).catch(() => null);
    if (!fetched || disposed || seq !== reloadSeq || snapshot.savedReview?.id !== before.id) return;
    const currentSaved = snapshot.savedReview;
    const keepCounts =
      writingNotes || writeEpoch !== noteWriteEpoch || fetched.revision < currentSaved.revision;
    const savedReview = keepCounts
      ? {
          ...fetched,
          revision: currentSaved.revision,
          commentCount: currentSaved.commentCount,
        }
      : fetched;
    const next = currentTargets(savedReview)[0];
    // Advance savedTargetId when off the Review tab (`!savedView && !inReview`), so
    // clicking the Review card or tab later opens the newest iteration (v2) without
    // shifting the comment target while browsing a commit inside Review.
    const advanceTarget = wasCurrent && next && next.id !== snapshot.savedTargetId;
    update({
      savedReview,
      ...(advanceTarget && !snapshot.savedView && !snapshot.inReview
        ? { savedTargetId: next.id }
        : {}),
    });
    // A Review that shows the current version moves to the new one; Changes stay.
    if (advanceTarget && snapshot.savedView) await selectSavedTarget(next.id);
  };
  /** Reads the saved review again when the window comes back or it changes. */
  const listenSaved = () => {
    if (typeof window === "undefined") return;
    window.addEventListener("focus", refreshSavedOnFocus);
    document.addEventListener("visibilitychange", refreshSavedOnVisibility);
    window.addEventListener(REVIEW_UPDATED, reloadSaved);
  };
  if (savedReviewId) listenSaved();

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async initialize() {
      // Until the catalogue answers, a workspace is loading, not empty: the
      // "Add a repository" page shows only when the host has none.
      const initGen = workspaceGeneration;
      update({ status: "loading" });
      // Restore a user's persisted explicit repo/branch override in a thread so
      // reloads or LRU pool evictions never reset back to the original checkout.
      const openInitialView = async (
        initial: NonNullable<ReviewControllerOptions["initialView"]>,
      ) => {
        const result = await readCatalogue().catch(() => undefined);
        if (disposed || workspaceGeneration !== initGen) return true;
        if (result) {
          hasRepositoryCatalogue = true;
          update({ repositories: result.repositories });
        }
        const repository =
          snapshot.repositories.find((entry) => entry.id === initial.repositoryId) ??
          snapshot.repositories.find(
            (entry) =>
              entry.path === initial.path ||
              entry.worktrees.some((tree) => tree.path === initial.path),
          );
        const branch = initial.branch
          ? repository?.branches.find((entry) => entry.name === initial.branch)
          : undefined;
        const resolvedPath = branch?.worktreePath ?? initial.path;
        choose({
          path: resolvedPath,
          ...(branch && !branch.worktreePath ? { branch } : {}),
        });
        await openWorkspace(resolvedPath, branch, repository?.id ?? initial.repositoryId);
        return true;
      };
      if (!savedReviewId) {
        void loadFileComments().catch(() => {});
        if (options.initialView) {
          await openInitialView(options.initialView);
          return;
        }
        const start = options.start;
        // A branch opens once, at its worktree or at its head commit, so the
        // catalogue comes first.
        if (start?.branch)
          try {
            const result = await readCatalogue();
            if (disposed || workspaceGeneration !== initGen) return;
            hasRepositoryCatalogue = true;
            update({ repositories: result.repositories });
            const repository =
              result.repositories.find((entry) => entry.id === start.repositoryId) ??
              result.repositories.find((entry) => entry.path === start.path);
            const branch = repository?.branches.find((entry) => entry.name === start.branch);
            if (repository && branch)
              return openWorkspace(branch.worktreePath ?? repository.path, branch, repository.id);
          } catch {
            /* The path alone still opens the repository. */
          }
        if (disposed || workspaceGeneration !== initGen) return;
        return openWorkspace(start?.path, undefined, start?.repositoryId);
      }
      try {
        const savedPath = `/api/reviews/${encodeURIComponent(savedReviewId)}`;
        savedReadAt = performance.now();
        const savedReview = await readWarm(fetcher, savedPath, () =>
          api.json(savedPath, savedReviewSchema),
        );
        if (disposed || workspaceGeneration !== initGen) return;
        update({ savedReview });
        void loadFileComments().catch(() => {});
        if (options.initialView) {
          await openInitialView(options.initialView);
          return;
        }
        const first = currentTargets(savedReview)[0] ?? savedReview.targets[0];
        if (!first) throw new Error("This review has no comparison.");
        // The checkout's session reads its repository again from Git and lists
        // the others as the host knows them, so the review opens without the
        // read of every repository's branches and worktrees.
        const sessionPath = `/api/session?${query({ repo: first.repo })}`;
        const early = readWarm(fetcher, sessionPath, () => api.json(sessionPath, sessionSchema));
        presession = { repo: first.repo, value: early };
        // The diff needs no Git, so it shows when it arrives. One that fails,
        // such as before its repository was added, loads again after the session.
        const load = loadSavedTarget(first, true);
        leading = { target: first, generation: reviewGeneration, load };
        const repositories = await early.then(
          (session) => session.repositories,
          () => undefined,
        );
        // The checkout's Git state renders the review's tools, which wait too.
        await options.lead?.();
        if (disposed || workspaceGeneration !== initGen) return;
        if (!repositories) presession = null;
        hasRepositoryCatalogue = true;
        update({ repositories: repositories ?? (await readCatalogue()).repositories });
        if (disposed || workspaceGeneration !== initGen) return;
        await selectSavedTarget(first.id);
      } catch (error) {
        if (disposed || workspaceGeneration !== initGen) return;
        update({
          status: "error",
          error:
            error instanceof HttpError && error.status === 401
              ? "Open the launch link shown by med to authorize this browser, then return to this review link."
              : message(error),
        });
      }
    },
    async attachSavedReview(id) {
      if (savedReviewId) return savedReviewId === id && !!snapshot.savedReview;
      savedReviewId = id;
      listenSaved();
      const savedReview = await api
        .json(`/api/reviews/${encodeURIComponent(id)}`, savedReviewSchema)
        .catch(() => null);
      if (disposed || savedReviewId !== id) return false;
      if (!savedReview) {
        // Release the slot on transient failure so a later retry can attach cleanly.
        savedReviewId = undefined;
        if (typeof window !== "undefined") {
          window.removeEventListener("focus", refreshSavedOnFocus);
          document.removeEventListener("visibilitychange", refreshSavedOnVisibility);
          window.removeEventListener(REVIEW_UPDATED, reloadSaved);
        }
        return false;
      }
      update({ savedReview });
      settle();
      return true;
    },
    // Another version or comparison shows whole; the Guide asks for Since again.
    selectSavedTarget: (id) => {
      sinceChoice = null;
      return selectSavedTarget(id);
    },
    returnToSavedReview: () =>
      snapshot.savedTargetId ? selectSavedTarget(snapshot.savedTargetId) : Promise.resolve(),
    showReview() {
      const saved = snapshot.savedReview;
      const id =
        (saved?.targets.some((target) => target.id === snapshot.savedTargetId)
          ? snapshot.savedTargetId
          : undefined) ?? (saved ? currentTargets(saved)[0]?.id : undefined);
      sinceChoice = null;
      if (!id || (snapshot.savedView && !snapshot.savedSince && snapshot.savedTargetId === id))
        return Promise.resolve();
      // Preserve the user's explicitly chosen repo/branch (`view`) when viewing Review.
      return selectSavedTarget(id, Boolean(view));
    },
    showSince(from) {
      const saved = snapshot.savedReview;
      const id =
        (saved?.targets.some((target) => target.id === snapshot.savedTargetId)
          ? snapshot.savedTargetId
          : undefined) ?? (saved ? currentTargets(saved)[0]?.id : undefined);
      sinceChoice = from;
      if (
        !id ||
        (snapshot.savedView && snapshot.savedSince === from && snapshot.savedTargetId === id)
      )
        return Promise.resolve();
      return selectSavedTarget(id, Boolean(view));
    },
    async markRead(version) {
      const saved = snapshot.savedReview;
      if (!saved || saved.readVersions?.includes(version)) return;
      const next = await api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/read`,
        savedReviewSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version }),
        },
      );
      if (disposed || snapshot.savedReview?.id !== saved.id) return;
      update({ savedReview: { ...snapshot.savedReview, readVersions: next.readVersions } });
    },
    async placeLines(lines) {
      const url = snapshot.review && browsingUrl(snapshot.review.id, "place");
      if (!url || !lines.length || !url.includes("?")) return lines.map(() => null);
      return (
        await api.json(
          url,
          z.object({
            lines: z.array(
              z
                .object({
                  line: z.number().int().positive(),
                  endLine: z.number().int().positive().optional(),
                })
                .nullable(),
            ),
          }),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lines }),
          },
        )
      ).lines;
    },
    async showChanges() {
      reviewSide = false;
      // Respect the user's explicit repo/branch choice (`view`) first; otherwise
      // use the review's own checkout or where the thread started.
      const fromReview = snapshot.savedView || snapshot.inReview;
      const own = ownChanges();
      const home = view?.path ?? own?.path ?? origin ?? snapshot.session?.repository.path;
      if (
        home &&
        snapshot.session &&
        (snapshot.session.repository.path !== home ||
          (view?.branch && (fromReview || snapshot.activeBranch !== view.branch.name)) ||
          (!view && fromReview && snapshot.historyRef))
      ) {
        liveChoice = choiceBeforeCommit = null;
        return openWorkspace(
          home,
          view?.branch,
          view
            ? (snapshot.activeRepositoryId ?? undefined)
            : own
              ? own.repositoryId
              : origin && origin === place?.path
                ? place.repositoryId
                : (snapshot.activeRepositoryId ?? undefined),
        );
      }
      const live = liveChoice ?? defaultChanges();
      if (
        !snapshot.savedView &&
        !snapshot.inReview &&
        comparisonKey(snapshot.comparison) === comparisonKey(live)
      )
        return;
      return selectComparison(live);
    },
    showAllChanges() {
      reviewSide = false;
      if (liveChoice?.kind === "commit") liveChoice = choiceBeforeCommit;
      return selectComparison(liveChoice ?? defaultChanges());
    },
    async follow(next) {
      const first = !origin && !!next.path;
      place = next;
      // The view starts where the agent starts. After that, the agent's
      // moves leave it alone: the reader chooses what the thread shows.
      if (!first || !next.path) return;
      origin = next.path;
      if (view || reviewSide || snapshot.savedView || ownChanges()) return;
      liveChoice = choiceBeforeCommit = null;
      await openWorkspace(next.path, undefined, next.repositoryId);
    },
    async setChangesBase(comparison) {
      // The base that the checkout has without a choice is not saved, so
      // the thread follows it: the one that the review on screen names for
      // this checkout, else the repository's usual one.
      const path = snapshot.session?.repository.path;
      const own = ownChanges();
      const usual = changesBase(
        snapshot.repositories.find((entry) => entry.id === snapshot.activeRepositoryId),
        snapshot.session?.repository.branch,
        own && own.path === path ? own.base : undefined,
      );
      const saving =
        place && comparison.base && place.path === path && (place.base ?? usual) !== comparison.base
          ? saveBase(comparison.base === usual ? undefined : comparison.base)
          : undefined;
      await selectComparison(comparison);
      await saving;
    },
    async copyFeedback() {
      await waitForNoteWrites();
      const saved = snapshot.savedReview;
      if (!saved) throw new Error("Open a saved review first.");
      const writeEpoch = noteWriteEpoch;
      const feedback = await api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/feedback`,
        savedFeedbackSchema,
      );
      await navigator.clipboard.writeText(feedback.text);
      if (
        !writingNotes &&
        writeEpoch === noteWriteEpoch &&
        snapshot.savedReview?.id === saved.id &&
        feedback.revision >= snapshot.savedReview.revision
      )
        update({
          savedReview: {
            ...snapshot.savedReview,
            revision: feedback.revision,
            commentCount: feedback.count,
          },
        });
      return feedback;
    },
    async clearSavedComments(expectedRevision) {
      await waitForNoteWrites();
      const saved = snapshot.savedReview;
      if (!saved) return;
      try {
        const cleared = await api.json(
          `/api/reviews/${encodeURIComponent(saved.id)}/clear`,
          savedReviewSchema,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expectedRevision }),
          },
        );
        if (disposed || snapshot.savedReview?.id !== saved.id) return;
        if (cleared.revision >= snapshot.savedReview.revision) update({ savedReview: cleared });
        // Clearing spans all targets, including one selected while the request was pending.
        if (snapshot.review) await loadNotes(snapshot.review.id, reviewGeneration);
      } catch (error) {
        await refreshSavedMetadata();
        throw error;
      }
    },
    async refreshReview() {
      const saved = snapshot.savedReview;
      if (!saved) throw new Error("Open a review to refresh it.");
      const next = await api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/refresh`,
        savedReviewSchema,
        { method: "POST" },
      );
      if (disposed || snapshot.savedReview?.id !== saved.id) return undefined;
      update({ savedReview: next });
      return next.iterations?.at(-1);
    },
    async setSavedGuide(guide) {
      const saved = snapshot.savedReview;
      if (!saved) throw new Error("Open a saved review to attach a guide.");
      const next = await api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/guide`,
        savedReviewSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ guide }),
        },
      );
      if (disposed || snapshot.savedReview?.id !== saved.id) return;
      // A guide change does not move the comment revision. Keep newer comment counts.
      update({
        savedReview:
          next.revision >= snapshot.savedReview.revision
            ? next
            : { ...snapshot.savedReview, guide: next.guide, iterations: next.iterations },
      });
    },
    async commentFile(mutation) {
      if (!place) throw new Error("Open a thread to comment on its files.");
      const { comments } = await api.json(
        `/api/threads/${encodeURIComponent(place.id)}/file-comments`,
        z.object({ comments: z.array(fileCommentSchema) }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(mutation),
        },
      );
      if (!disposed) update({ fileComments: comments });
      return comments;
    },
    async startSession(preset) {
      const saved = snapshot.savedReview;
      if (!saved) throw new Error("Open a review to start a session on it.");
      const started = await api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/start`,
        z.object({ thread: z.string() }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ preset }),
        },
      );
      // The host links the review to the new session.
      await refreshSavedMetadata().catch(() => {});
      return started.thread;
    },
    async saveReview({ title }) {
      const repo = snapshot.session?.repository.path;
      const comparison = snapshot.comparison;
      if (!repo || snapshot.session?.repository.git === false)
        throw new Error("Open a Git repository to save a review.");
      if (comparison.kind === "files" || comparison.kind === "patch")
        throw new Error("Saved reviews support Git comparisons and working changes.");
      const created = await api.json("/api/reviews", savedReviewSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, targets: [{ repo, comparison }] }),
      });
      return created.id;
    },
    async selectWorktree(path, repositoryId) {
      if (snapshot.session?.repository.git === false) {
        update({ error: "Worktrees are not available for this input." });
        return;
      }
      const find = () => {
        const repository = repositoryId
          ? snapshot.repositories.find((entry) => entry.id === repositoryId)
          : snapshot.repositories.find((entry) =>
              entry.worktrees.some((worktree) => worktree.path === path),
            );
        return repository?.worktrees.some((worktree) => worktree.path === path)
          ? repository
          : undefined;
      };
      let repository = find();
      // The agent's new worktree can be newer than the list that the page
      // read: read it again before the choice does nothing.
      if (!repository && hasRepositoryCatalogue && options.thread) {
        const gen = workspaceGeneration;
        const result = await api
          .json("/api/repositories", repositoriesSchema)
          .catch(() => undefined);
        if (disposed || workspaceGeneration !== gen) return;
        if (result) update({ repositories: result.repositories });
        repository = find();
      }
      if (!repository && hasRepositoryCatalogue) {
        if (options.thread) update({ error: `Med has no checkout at ${path}.` });
        return;
      }
      const id = repository?.id ?? repositoryId ?? snapshot.activeRepositoryId ?? undefined;
      // Record the reader's chosen checkout so switching to Review keeps it.
      choose({ path });
      return openWorkspace(path, undefined, id);
    },
    selectBranch(name, repositoryId) {
      const repository = snapshot.repositories.find(
        (entry) => entry.id === (repositoryId ?? snapshot.activeRepositoryId),
      );
      const branch = repository?.branches.find((entry) => entry.name === name);
      if (!branch || !repository || snapshot.session?.repository.git === false)
        return Promise.resolve();
      choose({
        path: branch.worktreePath ?? repository.path,
        // A branch that no checkout has: the view shows it from Git.
        ...(!branch.worktreePath && { branch }),
      });
      return openWorkspace(branch.worktreePath ?? repository.path, branch, repository.id);
    },
    refreshRepositories,
    addRepository,
    removeRepository,
    selectComparison: (comparison, inReview = false) => {
      reviewSide = inReview;
      if (!inReview) {
        if (comparison.kind === "commit" && liveChoice?.kind !== "commit")
          choiceBeforeCommit = liveChoice;
        liveChoice = comparison;
      }
      return selectComparison(comparison);
    },
    refresh,
    suspend() {
      if (suspended || disposed) return;
      suspended = true;
      iterationAbort?.abort();
      stopEvents();
    },
    resume() {
      if (!suspended || disposed) return;
      suspended = false;
      if (!snapshot.session) return;
      startEvents();
      // A review read ahead a moment ago, as for a thread under the pointer,
      // needs no second read.
      if (snapshot.savedReview && performance.now() - savedReadAt > SAVED_FRESH_MS)
        refreshSavedOnFocus();
      // Without a revision from before, or with a reload that did not run,
      // reload now; otherwise the stream's first event decides.
      if (
        options.events === false ||
        refreshPending ||
        eventRevision?.workspace !== workspaceGeneration
      ) {
        refreshPending = false;
        reconcile();
      }
    },
    async loadCommitDetails(id, signal) {
      const repo = snapshot.session?.repository.path;
      if (!repo) throw new Error("Open a repository first.");
      return api.json(`/api/commit?${query({ repo, id })}`, commitDetailsSchema, { signal });
    },
    async loadSince(version) {
      const saved = snapshot.savedReview;
      if (!saved) return null;
      return (
        await api.json(
          `/api/reviews/${encodeURIComponent(saved.id)}/since?${query({ version: String(version) })}`,
          z.object({ since: sinceSchema.nullable() }),
        )
      ).since;
    },
    async loadCodexReviews() {
      const saved = snapshot.savedReview;
      if (!saved) return [];
      return (
        await api.json(
          `/api/reviews/${encodeURIComponent(saved.id)}/codex-reviews`,
          codexReviewsSchema,
        )
      ).runs;
    },
    async loadPullRequestComments(refresh = false) {
      const saved = snapshot.savedReview;
      if (!saved?.pullRequestUrl) throw new Error("This review has no pull request.");
      return api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/pull-request${refresh ? "?refresh=1" : ""}`,
        pullRequestCommentsSchema,
      );
    },
    async loadLivePullRequest(refresh = false) {
      const saved = snapshot.savedReview;
      if (!saved?.pullRequestUrl) throw new Error("This review has no pull request.");
      return api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/pull-request-live${refresh ? "?refresh=1" : ""}`,
        livePullRequestSchema,
      );
    },
    async loadCheckLog(job) {
      const saved = snapshot.savedReview;
      if (!saved?.pullRequestUrl) throw new Error("This review has no pull request.");
      return api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/pull-request-log?job=${job}`,
        pullRequestCheckLogSchema,
      );
    },
    async changePullRequestReview(input) {
      const saved = snapshot.savedReview;
      if (!saved?.pullRequestUrl) throw new Error("This review has no pull request.");
      return api.json(
        `/api/reviews/${encodeURIComponent(saved.id)}/pull-request`,
        pullRequestCommentsSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      );
    },
    // A comment's answer can be on the review or on a file of the thread.
    refreshSavedReview: async () => {
      await Promise.all([
        snapshot.savedReview ? refreshSavedMetadata() : undefined,
        loadFileComments().catch(() => {}),
      ]);
    },
    async revealPath(repo, path) {
      await api.json("/api/reveal", revealSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo, path }),
      });
    },
    openInLinks: (repo) => api.json(`/api/open-in?repo=${encodeURIComponent(repo)}`, openInSchema),
    async openInEditor(repo, path, line, editor) {
      await api.json("/api/open-in", z.object({ opened: z.literal(true) }), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo, path, line, editor }),
      });
    },
    loadSources: (path) => loadSources(path),
    preloadSources,
    mutateNote,
    revealFile(id) {
      if (!snapshot.files.some((file) => file.id === id)) return;
      const semantic = snapshot.semantic
        ? reduceReviewState(snapshot.semantic, {
            type: "selection/select",
            fileKey: id,
            hunkIndex: 0,
            reveal: { anchor: "file-top", scrollToNote: false },
          })
        : null;
      update({ selectedFileId: id, semantic });
    },
    setFilter(filter) {
      const visibleFiles = filtered(snapshot.files, filter);
      const selectedFileId = visibleFiles.some((file) => file.id === snapshot.selectedFileId)
        ? snapshot.selectedFileId
        : firstFile(visibleFiles);
      const semantic = snapshot.semantic
        ? reduceReviewState(snapshot.semantic, { type: "filter/set", filter })
        : null;
      update({ filter, visibleFiles, selectedFileId, semantic });
    },
    dispose() {
      disposed = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", refreshSavedOnFocus);
        document.removeEventListener("visibilitychange", refreshSavedOnVisibility);
        window.removeEventListener(REVIEW_UPDATED, reloadSaved);
      }
      ++catalogueGeneration;
      catalogueAbort?.abort();
      navigation.clear();
      ++branchGeneration;
      branchAbort?.abort();
      ++workspaceGeneration;
      ++reviewGeneration;
      sessionAbort?.abort();
      reviewAbort?.abort();
      iterationAbort?.abort();
      commitsAbort?.abort();
      stopEvents();
      cancelSources();
      reviewCache.clear();
      lastLive = undefined;
      sourceCache.clear();
      listeners.clear();
    },
  };
}

export function useReviewController(controller: ReviewController): ReviewControllerSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}
