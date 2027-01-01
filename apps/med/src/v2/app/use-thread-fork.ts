import { useCallback, useLayoutEffect, useRef } from "react";
import { useLatest } from "@/v2/effects/use-latest";
import { forkSession } from "@/web/data/owned-session";
import type { ReplyDrafts } from "@/v2/app/reply-drafts";

// A provider may take a moment to make the branch. If the reader has moved
// on, keep the new tab and draft without taking the reader there.
export function useThreadFork(
  thread: string | undefined,
  compact: boolean,
  drafts: ReplyDrafts,
  select: (id: string) => void,
  notice: (message: string) => void,
) {
  const latest = useLatest({ thread, select, notice });
  const focus = useRef<string | null>(null);
  const pending = useRef(new Set<string>());
  useLayoutEffect(() => {
    if (!thread || focus.current !== thread) return;
    focus.current = null;
    if (compact) return;
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-slot="session-thread-shell"] [data-slot="token-input"] textarea',
    );
    input?.focus({ preventScroll: true });
    input?.setSelectionRange(input.value.length, input.value.length);
  }, [thread, compact]);
  return useCallback(
    async (at?: string) => {
      const id = latest.current.thread;
      if (!id || pending.current.has(id)) return;
      pending.current.add(id);
      try {
        const result = await forkSession(id, { at });
        if (result.draft)
          drafts.open(result.id).dispatch({ type: "replace-all", text: result.draft });
        if (latest.current.thread === id) {
          focus.current = result.id;
          latest.current.select(result.id);
        } else latest.current.notice("Created " + result.title);
      } catch (error) {
        latest.current.notice(
          error instanceof Error ? error.message : "Could not fork this conversation.",
        );
      } finally {
        pending.current.delete(id);
      }
    },
    [drafts, latest],
  );
}
