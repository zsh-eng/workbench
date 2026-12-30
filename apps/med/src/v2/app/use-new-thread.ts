import { useMemo, useState } from "react";
import { z } from "zod";
import type { ThreadList } from "@/shared/threads";
import { createApi } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";
import { useAgentPresets } from "@/web/data/owned-session";

interface NewThreadOptions {
  /** The dialog is open: the agent presets load then. */
  open: boolean;
  repos: ThreadList["repositories"];
  /** The daemon made the thread; its row arrives later on the threads stream. */
  onStarted: (threadId: string) => void;
}

/**
 * The New thread dialog's form. It lives above the dialog, so a draft prompt
 * and the chosen repository and agent stay when the dialog closes.
 */
export function useNewThread({ open, repos, onStarted }: NewThreadOptions) {
  const presets = useAgentPresets(open, browserFetch);
  const [newRepoId, setNewRepoId] = useState("");
  const [newPreset, setNewPreset] = useState("claude");
  const [newWorktree, setNewWorktree] = useState(true);
  const [newPrompt, setNewPrompt] = useState("");
  const [creatingThread, setCreatingThread] = useState(false);

  const [error, setError] = useState("");
  const effectiveRepoId = newRepoId
    ? (repos.find((r) => r.id === newRepoId)?.id ?? "")
    : (repos[0]?.id ?? "");
  const availablePresets = useMemo(() => (presets ?? []).filter((p) => p.available), [presets]);
  const effectivePreset = useMemo(() => {
    if (availablePresets.length === 0) return newPreset;
    return availablePresets.some((p) => p.id === newPreset) ? newPreset : availablePresets[0]!.id;
  }, [availablePresets, newPreset]);

  const handleCreateThread = async () => {
    if (!effectiveRepoId || !newPrompt.trim() || creatingThread) return;
    setError("");
    setCreatingThread(true);
    try {
      const res = await createApi(browserFetch, readBrowserToken()).json(
        "/api/threads",
        z.object({ thread: z.string() }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repositoryId: effectiveRepoId,
            prompt: newPrompt.trim(),
            preset: effectivePreset,
            worktree: newWorktree,
          }),
        },
      );
      setNewPrompt("");
      onStarted(res.thread);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start thread.");
    } finally {
      setCreatingThread(false);
    }
  };

  return {
    error,
    repos,
    effectiveRepoId,
    setNewRepoId,
    availablePresets,
    effectivePreset,
    setNewPreset,
    newWorktree,
    setNewWorktree,
    newPrompt,
    setNewPrompt,
    creatingThread,
    handleCreateThread,
  };
}

export type NewThreadForm = ReturnType<typeof useNewThread>;
