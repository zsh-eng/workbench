import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import type { ThreadList } from "@/shared/threads";
import {
  createThreadDrafts,
  emptyDraft,
  type DraftFields,
  type ThreadDraft,
} from "@/v2/app/thread-drafts";
import { isDraftPage, type DraftPage, type PageName } from "@/v2/behaviors/main-mode";
import { useWindowEvent } from "@/v2/effects/use-event";
import { useLatest } from "@/v2/effects/use-latest";
import { createApi } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";
import { useAgentPresetRequest } from "@/web/data/owned-session";

interface NewThreadOptions {
  page: PageName | null;
  repos: ThreadList["repositories"] | undefined;
  suggested?: string;
  onOpen: (page: PageName) => void;
  onStarted: (threadId: string) => void;
  onNotice: (message: string) => void;
}

/** A late reply belongs to the submitted draft, even after navigating away. */
export function useNewThread({
  page,
  repos,
  suggested,
  onOpen,
  onStarted,
  onNotice,
}: NewThreadOptions) {
  const [drafts] = useState(createThreadDrafts);
  const pages = useSyncExternalStore(drafts.subscribe, drafts.pages);
  const [blank, setBlank] = useState(emptyDraft);
  const [pending, setPending] = useState<DraftPage | null>(null);
  const [failure, setFailure] = useState<{ page: DraftPage; message: string } | null>(null);
  const latest = useLatest({ page, onStarted, onNotice });
  const open = page === "new" || isDraftPage(page);
  const id = isDraftPage(page) ? page : blank.page;
  const {
    agents: presets,
    failed: agentsFailed,
    retry: retryAgents,
  } = useAgentPresetRequest(open, browserFetch);
  const trigger = useRef<HTMLElement | null>(null);
  const availablePresets = useMemo(() => presets?.filter((p) => p.available) ?? [], [presets]);
  const begin = useCallback(
    (repositoryId = "") => {
      trigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setBlank({ ...emptyDraft(), repositoryId });
      onOpen("new");
    },
    [onOpen],
  );

  useWindowEvent("storage", (event) => drafts.refresh(event.key));

  function remove() {
    const result = drafts.remove(id);
    if (result === "removed") return true;
    setFailure({
      page: id,
      message:
        result === "changed"
          ? "The draft changed in another window. Check it before discarding."
          : "Could not remove the saved draft.",
    });
    return false;
  }

  function edit(fields: DraftFields) {
    if (pending === id) return;
    if (failure?.page === id) setFailure(null);
    if (!fields.prompt.trim()) {
      if (!remove()) return;
      setBlank({ ...fields, page: id, saved: false });
      return;
    }
    const target = drafts.write(id, fields);
    if (id === blank.page) setBlank(emptyDraft());
    if (page !== target) onOpen(target);
    if (id !== target) onNotice("This draft changed in another window. Both versions were kept.");
  }

  function resume(target: DraftPage) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onOpen(target);
    if (page === target)
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>('[data-slot="task-editor"]')
          ?.focus({ preventScroll: true }),
      );
  }
  function restoreFocus() {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const before = trigger.current;
      const fallback =
        document.querySelector<HTMLElement>('[data-slot="new-thread"]') ??
        document.querySelector<HTMLElement>('[data-slot="sidebar-toggle"]');
      (before !== document.body && before?.checkVisibility() ? before : fallback)?.focus({
        preventScroll: true,
      });
    });
  }
  function discard() {
    if (pending === id || !remove()) return;
    setFailure(null);
    begin();
  }
  async function start(draft: ThreadDraft, repositoryId: string, preset: string) {
    if (pending) return;
    if (!drafts.canStart(draft)) {
      setFailure({ page: id, message: "The draft changed in another window. Nothing was sent." });
      return;
    }
    setFailure(null);
    setPending(id);
    try {
      const result = await createApi(browserFetch, readBrowserToken()).json(
        "/api/threads",
        z.object({ thread: z.string() }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repositoryId,
            preset,
            prompt: draft.prompt.trim(),
            worktree: draft.worktree,
          }),
        },
      );
      const current = latest.current;
      const removed = drafts.find(id) === draft ? drafts.remove(id) : "changed";
      if (removed === "changed") {
        current.onNotice("Thread started. Your newer draft is still here.");
        return;
      }
      if (current.page === id) current.onStarted(result.thread);
      else current.onNotice("Thread started.");
      if (removed === "failed")
        current.onNotice("Thread started. The local draft could not be removed.");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not start thread.";
      setFailure({ page: id, message });
      if (latest.current.page !== id)
        latest.current.onNotice("Could not start thread. Your draft is still available.");
    } finally {
      setPending(null);
    }
  }

  return {
    open,
    id,
    drafts,
    pages,
    blank,
    repos: repos ?? [],
    waitingForRepos: !repos,
    suggested,
    availablePresets,
    loading: presets === null,
    pending,
    error: failure?.page === id ? failure.message : "",
    begin,
    resume,
    restoreFocus,
    agentsFailed,
    retryAgents,
    edit,
    discard,
    start,
  };
}

export type NewThreadForm = ReturnType<typeof useNewThread>;

export function useDraftEditor(form: NewThreadForm) {
  const { drafts, id, blank, repos, suggested, availablePresets } = form;
  const stored = useSyncExternalStore(drafts.subscribe, () => drafts.find(id));
  const draft = stored ?? blank;
  const { repositoryId, preset, prompt, worktree } = draft;
  const repoId = repositoryId || repos.find((r) => r.id === suggested)?.id || repos[0]?.id || "";
  const agentId =
    preset || availablePresets.find((p) => p.id === "claude")?.id || availablePresets[0]?.id || "";
  const repository = repos.find((r) => r.id === repoId);
  const agent = availablePresets.find((p) => p.id === agentId);
  const starting = form.pending === id;
  const length = prompt.trim().length;
  const ready = !!repository && !!agent && length > 0 && length <= 100_000 && !form.pending;
  const focusEditor = useCallback(
    (node: HTMLTextAreaElement | null) => {
      if (!node) return;
      const caret = drafts.carets.get(id);
      node.focus({ preventScroll: true });
      node.setSelectionRange(caret?.start ?? node.value.length, caret?.end ?? node.value.length);
      if (caret) node.scrollTop = caret.top;
      return () => {
        if (drafts.find(id))
          drafts.carets.set(id, {
            start: node.selectionStart,
            end: node.selectionEnd,
            top: node.scrollTop,
          });
      };
    },
    [drafts, id],
  );
  const edit = (patch: Partial<DraftFields>) =>
    form.edit({
      prompt,
      repositoryId: repoId,
      preset: agentId,
      worktree,
      updatedAt: Date.now(),
      ...patch,
    });
  const start = () => (ready ? form.start(draft, repoId, agentId) : undefined);
  return { draft, repository, agent, edit, ready, start, starting, focusEditor };
}
