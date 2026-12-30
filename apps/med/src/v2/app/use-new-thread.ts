import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import {
  refreshTaskImage,
  forgetImages,
  promptImages,
  usePromptImages,
} from "@/v2/effects/use-prompt-images";
import type { AgentChoices } from "@/shared/owned-session";
import type { ThreadList } from "@/shared/threads";
import {
  createThreadDrafts,
  readDrafts,
  draftPageOfKey,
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
import {
  sessionChoices,
  useAgentOptionRequest,
  useAgentPresetRequest,
} from "@/web/data/owned-session";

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

  useWindowEvent("storage", ({ key }) => {
    const page = draftPageOfKey(key);
    if (!page) return refreshTaskImage(key);
    const before = drafts.find(page)?.images;
    drafts.refresh(key);
    const after = drafts.find(page)?.images;
    release(before?.filter((id) => !after?.includes(id)));
  });

  // A conflict can give the same screenshot to two local copies. Only
  // release the bytes when neither copy refers to it.
  function release(ids: string[] | undefined) {
    if (!ids?.length) return;
    const used = new Set([...drafts.all(), ...readDrafts()].flatMap((draft) => draft.images ?? []));
    forgetImages(
      "task",
      ids.filter((id) => !used.has(id)),
    );
  }
  function remove() {
    const before = drafts.find(id)?.images;
    const result = drafts.remove(id);
    if (result === "removed") {
      release(before);
      return true;
    }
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
    if (!fields.prompt.trim() && !fields.images?.length) {
      if (!remove()) return;
      setBlank({ ...fields, page: id, saved: false });
      return;
    }
    const before = drafts.find(id)?.images;
    const target = drafts.write(id, fields);
    if (before && before !== fields.images) release(before);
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
  async function start(
    draft: ThreadDraft,
    repositoryId: string,
    preset: string,
    choices?: AgentChoices,
  ) {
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
            choices,
            prompt: draft.prompt.trim(),
            ...(draft.images?.length ? { images: promptImages("task", draft.images) } : {}),
            worktree: draft.worktree,
          }),
        },
      );
      const current = latest.current;
      const removed = drafts.find(id) === draft ? drafts.remove(id) : "changed";
      if (removed === "removed") release(draft.images);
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
  const request = useAgentOptionRequest(agent?.id);
  const last = draft.choices?.[agentId];
  const { model, effort, efforts } = sessionChoices(request.options, last);
  // Compare the stored request with what this agent currently offers.
  // A missing choice requires an explicit replacement, even on Mod+Enter.
  const unavailable = !!(
    (last?.model && last.model !== model) ||
    (last?.effort && last.effort !== effort)
  );
  const starting = form.pending === id;
  const length = prompt.trim().length;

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
      images: draft.images,
      repositoryId: repoId,
      preset: agentId,
      choices: draft.choices,
      worktree,
      updatedAt: Date.now(),
      ...patch,
    });
  const pictures = usePromptImages(
    "task",
    draft.images,
    (images) => edit({ images }),
    starting,
    (imageId) => readDrafts().some((entry) => entry.images?.includes(imageId)),
  );
  function choose(next?: Pick<AgentChoices, "model" | "effort">) {
    const choices = { ...draft.choices };
    if (next) {
      const actual = sessionChoices(request.options, { model, effort, ...next });
      choices[agentId] = { model: actual.model, effort: actual.effort };
    } else delete choices[agentId];
    edit({ choices });
  }
  const ready =
    (!last || request.verified) &&
    !unavailable &&
    !!repository &&
    !!agent &&
    length > 0 &&
    length <= 100_000 &&
    !form.pending &&
    !pictures.blocked;
  const start = () =>
    ready ? form.start(draft, repoId, agentId, last ? { model, effort } : undefined) : undefined;
  const picker = { ...request, model, effort, efforts, choose, unavailable, last };
  return { draft, repository, agent, edit, ready, start, starting, focusEditor, pictures, picker };
}
