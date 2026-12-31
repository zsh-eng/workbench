import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { z } from "zod";
import { groupGuideFiles } from "@/shared/guide-paths";
import { savedReviewSchema, type SavedReview } from "@/shared/saved-review";
import type { Thread } from "@/shared/threads";
import {
  mapDaemonNotesToAgentThreads,
  parseUnifiedPatchToDiffFiles,
} from "@/v2/app/daemon-adapter";
import type { RightPanel } from "@/v2/app/types";
import type { AgentCommentThread } from "@/v2/behaviors/comments";
import { diffsOfPatchAfter, type PatchDiffs } from "@/v2/behaviors/diff-lines";
import type { createDocumentDrafts } from "@/v2/behaviors/document-drafts";
import { createRevisionChain, type RevisionChain } from "@/v2/behaviors/revision-chain";
import type { DiffFile, GuidedReviewData } from "@/v2/primitives/DiffViewer";
import { createApi, HttpError, notesSchema, reviewSchema } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";

type Notes = z.infer<typeof notesSchema>;

/** What the host gave for one saved review. Each field is for `reviewId` only. */
interface LoadedReview {
  reviewId: string;
  attempt: number;
  readError: "notes" | "review" | null;
  /** Null when the review could not be read. */
  review: GuidedReviewData | null;
  /** The review's patch as Pierre read it. */
  read: PatchDiffs;
  /** The comments that the daemon keeps, when the review's target has them. */
  notes: { notesUrl: string; threads: readonly AgentCommentThread[] } | null;
}

const NO_DIFFS: PatchDiffs = { diffs: new Map(), parts: new Map() };

const NO_COMMENTS: readonly AgentCommentThread[] = [];

/**
 * The saved review that the Review panel shows, read each time the panel
 * shows. Without the host's revision the page cannot save a comment.
 * A failed notes read leaves the patch readable, with a way to retry.
 * What the hook gives is always for the
 * active review: another review's answer, notes or drafts never show, and a
 * comment never goes to another review's notes.
 */
export function useGuidedReview(
  thread: Thread,
  /** The Review panel shows the guide. */
  shows: boolean,
  rightPanel: RightPanel,
  onNotice: (message: string | null) => void,
  comments: ReturnType<typeof createDocumentDrafts>,
) {
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const activeReviewId = selectedReviewId ?? thread.reviews[0]?.id ?? null;
  const drafts = useMemo(
    () => comments("guide:" + (activeReviewId ?? "")),
    [comments, activeReviewId],
  );
  const unconfirmed = useSyncExternalStore(drafts.subscribe, drafts.unconfirmed);
  const [loaded, setLoaded] = useState<LoadedReview | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The writes of each notes URL, in order. A chain lasts past a new read of
  // its review, so a write in flight and the read agree on the revision.
  const chains = useRef(new Map<string, RevisionChain<Notes>>());
  // The last patch that was read, and its review. The panel reads the review
  // each time it shows: a file whose part of the patch is the same keeps its
  // object, so Pierre does not draw it again.
  const lastRead = useRef<{ reviewId: string; read: PatchDiffs }>(undefined);

  const shownReviewId = shows && rightPanel === "review" ? activeReviewId : null;
  const current = loaded && loaded.reviewId === activeReviewId ? loaded : null;
  const noteContext = current?.notes ?? null;

  useEffect(() => {
    if (!shownReviewId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const api = createApi(browserFetch, readBrowserToken());
    void (async () => {
      try {
        const reviewUrl = `/api/reviews/${encodeURIComponent(shownReviewId)}`;
        const saved: SavedReview = await api.json(reviewUrl, savedReviewSchema, { signal });
        const primaryTarget = saved.targets[0];
        let diffFiles: DiffFile[] = [];
        let read = NO_DIFFS;
        let notes: LoadedReview["notes"] = null;
        let requestedNotes: string | undefined;
        if (primaryTarget) {
          const targetBase = `${reviewUrl}/targets/${encodeURIComponent(primaryTarget.id)}`;
          const notesUrl = `${targetBase}/notes`;
          requestedNotes = notesUrl;
          const [targetReview, targetNotes] = await Promise.all([
            api.json(`${targetBase}/review`, reviewSchema, { signal }),
            api.json(notesUrl, notesSchema, { signal }).catch(() => null),
          ]);
          if (signal.aborted) return;
          diffFiles = parseUnifiedPatchToDiffFiles(targetReview.patch, targetReview.files);
          const before = lastRead.current;
          read = diffsOfPatchAfter(
            targetReview.patch,
            before?.reviewId === shownReviewId ? before.read : undefined,
          );
          if (targetNotes) {
            let chain = chains.current.get(notesUrl);
            if (chain && chain.latest().reviewId === targetNotes.reviewId) {
              chain.observe(targetNotes);
            } else {
              chain = createRevisionChain(targetNotes);
              chains.current.set(notesUrl, chain);
            }
            notes = { notesUrl, threads: mapDaemonNotesToAgentThreads(chain.latest().notes) };
          }
        }
        if (signal.aborted) return;
        lastRead.current = { reviewId: shownReviewId, read };
        const { groups, rest } = groupGuideFiles(saved.guide?.segments ?? [], diffFiles, (file) => [
          file.path,
        ]);
        const guideSections = groups.map(({ segment, files }, idx) => ({
          id: "seg-" + idx,
          title: segment.title,
          narrative: (
            (segment.critical ? "**Read with care.** " : "") + (segment.summary ?? "")
          ).trim(),
          files,
        }));
        if (rest.length || !groups.length) {
          guideSections.push({
            id: "all-changes",
            title: groups.length ? "Other files" : "Changed files",
            narrative: "",
            files: rest,
          });
        }
        setLoaded((previous) => ({
          reviewId: shownReviewId,
          attempt,
          readError: primaryTarget && !notes ? "notes" : null,
          review: {
            id: saved.id,
            title: saved.title,
            summary: saved.guide?.summary ?? "",
            revision: saved.iterations?.length ?? Math.max(1, saved.revision),
            attachedToSession: thread.id,
            sections: guideSections,
          },
          read,
          // A refresh can fail while the reader is writing a reply on the
          // cached page. Keep that card mounted, but lock writes until retry.
          notes:
            notes ??
            (previous?.notes && previous.notes.notesUrl === requestedNotes ? previous.notes : null),
        }));
      } catch {
        if (!signal.aborted)
          setLoaded((previous) =>
            previous?.reviewId === shownReviewId
              ? { ...previous, attempt, readError: "review" }
              : {
                  reviewId: shownReviewId,
                  attempt,
                  readError: "review",
                  review: null,
                  read: NO_DIFFS,
                  notes: null,
                },
          );
      }
    })();
    return () => controller.abort();
  }, [shownReviewId, thread.id, attempt]);

  const notesUrl = noteContext?.notesUrl;
  const persistNoteMutation = useCallback(
    async (mutation: {
      type: "add";
      note: {
        path: string;
        side: "new" | "old";
        line: number;
        endLine?: number;
        text: string;
        parentId?: string;
      };
    }) => {
      const chain = notesUrl ? chains.current.get(notesUrl) : undefined;
      if (!notesUrl || !chain) return false;
      const api = createApi(browserFetch, readBrowserToken());
      const { reviewId } = chain.latest();
      // The notes show only while the panel still has this review's notes.
      const show = () => {
        const threads = mapDaemonNotesToAgentThreads(chain.latest().notes);
        setLoaded((previous) =>
          previous?.notes?.notesUrl === notesUrl
            ? { ...previous, notes: { notesUrl, threads } }
            : previous,
        );
      };
      const post = async (expectedRevision: number) => {
        const answer = await api.json(notesUrl, notesSchema, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reviewId, expectedRevision, mutation }),
        });
        if (answer.reviewId !== reviewId) throw new Error("Notes belong to a different review.");
        return answer;
      };
      try {
        await chain.write(async (expectedRevision) => {
          try {
            return await post(expectedRevision);
          } catch (err: unknown) {
            if (!(err instanceof HttpError && err.status === 409)) throw err;
            // Another window or an agent wrote first, as when the agent answers
            // a comment. Take the host's notes and send the comment once more:
            // the host refused it, and a new comment does not need the old revision.
            const fresh = await api.json(notesUrl, notesSchema).catch(() => null);
            if (!fresh || fresh.reviewId !== reviewId || !chain.observe(fresh)) throw err;
            show();
            return post(fresh.revision);
          }
        });
        show();
        return true;
      } catch (err: unknown) {
        const reason = err instanceof Error ? err.message : "Could not save review comment.";
        onNotice(reason);
        return { recover: () => drafts.keep(mutation.note.text, reason) };
      }
    },
    [notesUrl, onNotice, drafts],
  );

  /**
   * Shows a daemon note as resolved or open again. The host has no call that
   * saves this for a review note, so it lasts until the next read of the notes.
   */
  const toggleNoteResolved = useCallback((id: string) => {
    setLoaded((previous) =>
      previous?.notes
        ? {
            ...previous,
            notes: {
              ...previous.notes,
              threads: previous.notes.threads.map((c) =>
                c.id === id
                  ? { ...c, status: c.status === "resolved" ? "replied" : "resolved" }
                  : c,
              ),
            },
          }
        : previous,
    );
  }, []);

  return {
    unconfirmed,
    discard: drafts.discard,
    activeReviewId,
    setSelectedReviewId,
    guidedReview: current?.review ?? null,
    guidedDiffs: current?.read.diffs ?? NO_DIFFS.diffs,
    // The first read of a review. A later read keeps the review on screen.
    reviewLoading: shownReviewId !== null && !current,
    retrying: current !== null && current.attempt !== attempt,
    retry: () => setAttempt((number) => number + 1),
    readError: current?.readError ?? null,
    displayedAgentComments: noteContext?.threads ?? NO_COMMENTS,
    toggleNoteResolved,
    persistNoteMutation,
  };
}

export type GuidedReview = ReturnType<typeof useGuidedReview>;
