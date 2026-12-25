import { useState } from "react";
import { parseUnifiedPatchToDiffFiles } from "@/v2/app/daemon-adapter";
import type { RightPanel } from "@/v2/app/types";
import { useRefresh } from "@/v2/app/use-refresh";
import { diffsOfPatchAfter, type PatchDiffs } from "@/v2/behaviors/diff-lines";
import type { DiffFile } from "@/v2/primitives/DiffViewer";
import { createApi, reviewSchema } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";

/** An agent that works changes its thread many times a second: one diff each four seconds at most. */
const CHANGES_PAUSE = 4000;

interface Loaded {
  repo: string;
  /** The patch that `files` came from: the same patch again changes nothing. */
  patch: string;
  files: DiffFile[];
  /** The same patch as Pierre reads it, for the lines. */
  read: PatchDiffs;
  error: string | null;
}

/**
 * The working diff of a thread's checkout while the Changes panel shows. It is
 * read when the panel shows, and again when `version` changes (the thread
 * changed) or the window gets focus. A later read keeps the diff on screen.
 */
export function useWorkingChanges(
  rightSidebarOpen: boolean,
  rightPanel: RightPanel,
  activeRepoPath: string | undefined,
  version: string | number,
) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const shown = rightSidebarOpen && rightPanel === "changes" ? (activeRepoPath ?? null) : null;

  useRefresh(shown, version, CHANGES_PAUSE, (repo, signal, accept) => {
    createApi(browserFetch, readBrowserToken())
      .json("/api/review", reviewSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo, comparison: { kind: "working" } }),
        signal,
      })
      .then((res) => {
        if (!accept()) return;
        setLoaded((previous) =>
          previous?.repo === repo && previous.patch === res.patch && !previous.error
            ? previous
            : {
                repo,
                patch: res.patch,
                files: parseUnifiedPatchToDiffFiles(res.patch, res.files),
                // A file that did not change keeps its object, so Pierre does not draw it again.
                read: diffsOfPatchAfter(
                  res.patch,
                  previous?.repo === repo ? previous.read : undefined,
                ),
                error: null,
              },
        );
      })
      .catch((err: unknown) => {
        if (signal.aborted) return;
        const error = err instanceof Error ? err.message : "Could not load working diff.";
        // A later read that fails keeps the diff that the panel shows.
        setLoaded((previous) =>
          previous?.repo === repo && !previous.error
            ? previous
            : { repo, patch: "", files: [], read: NO_DIFFS, error },
        );
      });
  });

  const current = loaded?.repo === activeRepoPath ? loaded : null;
  return {
    changesFiles: current?.files ?? NO_FILES,
    changesDiffs: (current?.read ?? NO_DIFFS).diffs,
    changesLoading: shown !== null && !current,
    changesError: current?.error ?? null,
  };
}

const NO_FILES: DiffFile[] = [];
const NO_DIFFS: PatchDiffs = { diffs: new Map(), parts: new Map() };

export type WorkingChanges = ReturnType<typeof useWorkingChanges>;
