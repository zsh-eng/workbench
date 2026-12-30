import type { FileDiffMetadata } from "@pierre/diffs";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { diffsOfPatch } from "@/v2/behaviors/diff-lines";
import type { createDocumentDrafts } from "@/v2/behaviors/document-drafts";
import type { DocumentEdit } from "@/v2/behaviors/document-edit";
import { createApi, HttpError, reviewSchema } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";

const stateSchema = z.object({ text: z.string(), hash: z.string(), path: z.string() });
const fileSchema = stateSchema.extend({ target: z.string(), version: z.number() });
const readSchema = z.union([z.object({ same: z.literal(true), hash: z.string() }), fileSchema]);

type ReviewFile = z.infer<typeof fileSchema>;

/** How often the window asks if the file has a new text: an agent edits it on the disk. */
const ASK_EVERY = 2000;
/** How many times an edit is made again on a newer text before it is given up. */
const TRIES = 4;
/** How long a write waits before it goes again, when the host did not answer. */
const WAITS = [400, 1200, 3000];
/** How long after a failed read of the diffs they are read again. */
const DIFFS_AGAIN = 4000;
const NO_DIFFS: ReadonlyMap<string, FileDiffMetadata> = new Map();

interface Shown {
  reviewId: string;
  /** The file as the host has it. */
  file?: ReviewFile;
  /** The text with the reader's edits that the host does not have yet. */
  ahead?: string;
  /** Why the review has no file to show. */
  failure?: string;
}

/**
 * A review as its Markdown file (`@/shared/review-file`), from the host, for
 * the review `reviewId`: nothing is read while it is null. While `asks` is
 * false the file that was read stays, and the host is not asked for a new
 * text: the page is out of view.
 *
 * The file is the place of the review's comments, and an agent edits it on
 * the disk, so the window asks for a new text often, with the hash of the
 * text that it has: the host sends the text only when it changed.
 *
 * `change` shows the reader's edit at once and writes it. Edits are written
 * one at a time. An edit comes with the text that it was made on: when the
 * file has another text by then, the edit is made again on that text, so the
 * other writer's lines stay.
 */
export function useReviewFile(
  reviewId: string | null,
  asks: boolean,
  onNotice: (message: string | null) => void,
  comments: ReturnType<typeof createDocumentDrafts>,
) {
  const drafts = useMemo(() => comments("review:" + (reviewId ?? "")), [comments, reviewId]);
  const saving = useSyncExternalStore(drafts.subscribe, drafts.saving);
  const unconfirmed = useSyncExternalStore(drafts.subscribe, drafts.unconfirmed);
  const [shown, setShown] = useState<Shown | null>(null);
  const [diffs, setDiffs] = useState<{
    of: string;
    files: ReadonlyMap<string, FileDiffMetadata>;
  } | null>(null);
  // The file as the host has it, for the writes: they do not wait for a render.
  const host = useRef<{ reviewId: string; file: ReviewFile } | null>(null);
  // The writes, one after the other, and how many are not done.
  const writes = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  // Counts the writes: a read that started before a write ended is old.
  const written = useRef(0);

  const current = shown && shown.reviewId === reviewId ? shown : null;
  const file = current?.file;

  useEffect(() => {
    if (!reviewId || !asks) return;
    const controller = new AbortController();
    const { signal } = controller;
    const api = createApi(browserFetch, readBrowserToken());
    const url = `/api/reviews/${encodeURIComponent(reviewId)}/file`;
    let asking = false;
    const ask = async () => {
      // A write gives the file's new text: no read while one is on its way.
      if (asking || waiting.current > 0 || document.hidden) return;
      asking = true;
      const at = written.current;
      const had = host.current?.reviewId === reviewId ? host.current.file : undefined;
      try {
        const answer = await api.json(
          had ? `${url}?known=${encodeURIComponent(had.hash)}` : url,
          readSchema,
          { signal },
        );
        if (signal.aborted || at !== written.current || waiting.current > 0) return;
        if ("same" in answer) {
          // The page can show another review's failure: this review's file is still good.
          if (had)
            setShown((previous) =>
              previous?.reviewId === reviewId && previous.file ? previous : { reviewId, file: had },
            );
          return;
        }
        host.current = { reviewId, file: answer };
        setShown({ reviewId, file: answer });
      } catch (error) {
        if (signal.aborted) return;
        // A file that showed stays when a later read fails: the next one can be good.
        if (host.current?.reviewId === reviewId) return;
        setShown({
          reviewId,
          failure:
            error instanceof HttpError && error.code === "review-file-missing"
              ? "This review has no change to show."
              : error instanceof Error
                ? error.message
                : "Could not read the review's file.",
        });
      } finally {
        asking = false;
      }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), ASK_EVERY);
    // The reader comes back to the window: the file can be new.
    const back = () => void ask();
    document.addEventListener("visibilitychange", back);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [reviewId, asks]);

  // The change's diffs: read once for a version of a review, and again
  // after a read that failed.
  const target = file?.target;
  const version = file?.version;
  const diffsOf = reviewId && target !== undefined ? `${reviewId}:${target}:${version}` : null;
  const [failed, setFailed] = useState(0);
  const have = diffs !== null && diffs.of === diffsOf;
  useEffect(() => {
    // Not again for diffs that are here, and not while the page is out of view.
    if (!reviewId || target === undefined || !diffsOf || have || !asks) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer = 0;
    const api = createApi(browserFetch, readBrowserToken());
    void api
      .json(
        `/api/reviews/${encodeURIComponent(reviewId)}/targets/${encodeURIComponent(target)}/review`,
        reviewSchema,
        { signal },
      )
      .then((review) => {
        if (!signal.aborted) setDiffs({ of: diffsOf, files: diffsOfPatch(review.patch) });
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        // The first failure tells the reader; each one tries again.
        if (failed === 0)
          onNotice(error instanceof Error ? error.message : "Could not read the review's diffs.");
        timer = window.setTimeout(() => setFailed((count) => count + 1), DIFFS_AGAIN);
      });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [reviewId, target, diffsOf, have, asks, failed, onNotice]);

  const change = useCallback(
    /** `next` is the edit `again`, made on `base`: the text on the page. */
    (next: string, again: DocumentEdit, base: string, body?: string) => {
      if (!reviewId) return;
      if (host.current?.reviewId !== reviewId) {
        const reason = "The review changed before this edit could be saved.";
        if (body) drafts.keep(body, reason);
        onNotice(reason);
        return;
      }
      setShown((previous) =>
        previous?.reviewId === reviewId && previous.file ? { ...previous, ahead: next } : previous,
      );
      waiting.current++;
      const finish = drafts.beginWrite();
      const api = createApi(browserFetch, readBrowserToken());
      const url = `/api/reviews/${encodeURIComponent(reviewId)}/file`;
      /** Writes the edit. Gives why it could not be written, if so. */
      const send = async (): Promise<string | undefined> => {
        try {
          let waits = 0;
          for (let tries = 0; ;) {
            const before = host.current;
            if (before?.reviewId !== reviewId)
              return "The review changed before this edit could be saved.";
            // The hash names the host's text: `next` goes with it only when
            // the edit was made on that text.
            const text = before.file.text === base ? next : again(before.file.text);
            if (text === undefined)
              return "The review's file changed under your comment. It was not saved.";
            try {
              const state = await api.json(url, stateSchema, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text, hash: before.file.hash }),
              });
              if (host.current?.reviewId === reviewId)
                host.current = { reviewId, file: { ...before.file, ...state } };
              return undefined;
            } catch (error) {
              const refused = error instanceof HttpError && error.status === 409;
              // The host did not answer, as when it starts again: the
              // reader's words are only here, so the write waits and goes again.
              const away = !(error instanceof HttpError) || error.status >= 500;
              if (!refused && away && waits < WAITS.length) {
                await new Promise((done) => setTimeout(done, WAITS[waits++]));
                continue;
              }
              if (!refused || tries++ >= TRIES) throw error;
              // Another writer was first: its text, and the edit again on it.
              // The text can be of a new version of the review.
              const fresh = await api.json(url, fileSchema);
              if (host.current?.reviewId === reviewId) host.current = { reviewId, file: fresh };
            }
          }
        } catch (error) {
          return error instanceof Error ? error.message : "Could not save the comment.";
        }
      };
      const write = async () => {
        const failure = await send();
        written.current++;
        waiting.current--;
        finish();
        const now = host.current;
        // The last write is done: the page shows the file as the host has it.
        if (waiting.current === 0 && now?.reviewId === reviewId)
          setShown((previous) =>
            previous?.reviewId === reviewId ? { reviewId, file: now.file } : previous,
          );
        if (failure) {
          if (body) drafts.keep(body, failure);
          onNotice(failure);
        }
      };
      writes.current = writes.current.then(write, write);
    },
    [reviewId, onNotice, drafts],
  );

  return {
    /** The first read of the file is not done. */
    loading: reviewId !== null && !current,
    failure: current?.failure,
    saving: saving || current?.ahead !== undefined,
    unconfirmed,
    discard: drafts.discard,
    text: current?.ahead ?? file?.text,
    /** Where the file is, for an agent to read and edit. */
    path: file?.path,
    /**
     * An empty map while the first diffs load: the page starts its workers
     * with it. While the diffs of a new version load, the last version's
     * stay: the page keeps its height, and so its place.
     */
    diffs:
      diffs && (have || (reviewId !== null && diffs.of.startsWith(`${reviewId}:`)))
        ? diffs.files
        : NO_DIFFS,
    diffsLoading: !have,
    change,
  };
}

export type ReviewFileView = ReturnType<typeof useReviewFile>;
