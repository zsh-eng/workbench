import { useEffect, useSyncExternalStore } from "react";
import type { AgentMessage, PromptImage } from "@/shared/agent-inbox";
import type { OwnedState } from "@/shared/owned-session";
import { replyPayload, type ReplyBox, type ReplyDraft } from "@/v2/behaviors/reply-box";
import { createTokenInputState } from "@/v2/behaviors/token-input";
import { restorePictures } from "@/v2/effects/use-prompt-images";
import { HttpError } from "@/web/data/api";
import type { AgentInbox } from "@/web/data/agent-inbox";
import { useViewSetting, viewSettings } from "@/web/data/view-settings";

type Copy = { thread: string; draft: ReplyDraft; images: PromptImage[]; size: number };
const queued = (message: AgentMessage) => message.queued && message.delivery === "pending";

// The host returns the text on recall. Retain the structured references
// and original pictures only in this window, never in the sent-history
// storage. Bound the cache across all threads, including ones no longer open.
export function createQueuedReplies() {
  const copies = new Map<string, Copy>();
  const busy = new Set<string>();
  const listeners = new Set<() => void>();
  let revision = 0;
  const notify = () => {
    revision++;
    for (const fn of listeners) fn();
  };
  const forget = (id: string) => copies.delete(id);
  return {
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    version: () => revision,
    save(thread: string, message: AgentMessage, original: ReplyDraft, images: PromptImage[]) {
      if (!queued(message) || !(message.attachmentCount || message.imageCount)) return;
      const { draftText, segments, nextTokenSeq } = original.input;
      const draft = { input: { ...createTokenInputState(), draftText, segments, nextTokenSeq } };
      const size =
        images.reduce((sum, file) => sum + file.data.length, 0) + JSON.stringify(draft).length;
      copies.set(message.id, { thread, draft, images, size });
      let total = [...copies.values()].reduce((n, c) => n + c.size, 0);
      for (const [id, copy] of copies) {
        if (total <= 20 * 1024 * 1024 && copies.size <= 64) break;
        forget(id);
        total -= copy.size;
      }
      notify();
    },
    copy(thread: string, id: string) {
      const copy = copies.get(id);
      return copy?.thread === thread ? copy : undefined;
    },
    prune(thread: string, messages: readonly AgentMessage[]) {
      if (!copies.size) return;
      const keep = new Set(messages.filter(queued).map((m) => m.id));
      for (const [id, copy] of copies)
        if (copy.thread === thread && !keep.has(id) && !busy.has(id)) forget(id);
    },
    busy: (id: string) => busy.has(id),
    begin(id: string) {
      if (busy.has(id)) return false;
      busy.add(id);
      notify();
      return true;
    },
    end(id: string, remove: boolean) {
      busy.delete(id);
      if (remove) forget(id);
      notify();
    },
  };
}

export function useFollowUps(
  thread: string,
  agent: string | undefined,
  state: OwnedState | null,
  inbox: AgentInbox,
  box: ReplyBox,
  memory: ReturnType<typeof createQueuedReplies>,
  notice: (message: string) => void,
) {
  const preference = useViewSetting(viewSettings.followUp);
  const working = state?.status === "working";
  const steer = agent === "claude" || (state?.capabilities?.steer ?? agent === "codex");
  // Preserve intent even while the last snapshot shows idle. A second
  // POST can reach a running agent before the first status event arrives.
  // The host ignores afterTurn on a genuinely idle session.
  const queue = preference === "queue" || !steer;
  const messages = inbox.state?.messages;
  useSyncExternalStore(memory.subscribe, memory.version);
  // A delivery in another window ends the lifetime of our in-memory copy.
  useEffect(() => {
    if (messages) memory.prune(thread, messages);
  }, [thread, messages, memory]);
  async function run(
    message: AgentMessage,
    action: "now" | "edit" | "remove",
    origin: HTMLElement,
  ) {
    const { id } = message;
    if (!memory.begin(id)) return;
    const release = box.pin();
    const original = memory.copy(thread, id);
    const editor = origin
      .closest("main")
      ?.querySelector<HTMLTextAreaElement>('[data-slot="token-input"] textarea');
    const draft = (text: string): ReplyDraft =>
      original
        ? { ...original.draft, images: restorePictures(original.images) }
        : { input: { ...createTokenInputState(), draftText: text } };
    let removed = false;
    try {
      if (action === "now") {
        await inbox.sendNow!(id);
        return;
      }
      const taken = await inbox.takeBack!(id);
      removed = true;
      if (action === "remove") return;
      const shown = box.recall(draft(taken.text));
      if (!shown) notice("Recalled message saved beside your draft.");
      if (
        shown &&
        editor?.isConnected &&
        editor.checkVisibility() &&
        (document.activeElement === origin ||
          document.activeElement === document.body ||
          document.activeElement === editor)
      )
        editor.focus({ preventScroll: true });
    } catch (error) {
      // An interrupted response may follow a successful removal. Keep a
      // recoverable copy when editing, but never guess after a host refusal
      // (e.g. another window already delivered the message).
      if (action === "edit" && !removed && !(error instanceof HttpError && error.status < 500)) {
        const warning = "Check the queue before retrying the recalled message.";
        const copy = draft(message.text);
        // The original may still be queued or delivered. An unchanged retry
        // must pass through the host's idempotent send with the same ID.
        const payload = {
          ...replyPayload(copy),
          ...(message.afterTurn ? { afterTurn: true } : {}),
        };
        if (!box.recall({ ...copy, error: warning, retry: { id, payload } })) notice(warning);
      } else {
        notice(error instanceof Error ? error.message : "Could not change the queued message.");
      }
    } finally {
      memory.end(id, removed);
      release();
    }
  }
  const rows = (messages ?? []).filter(queued).map((message) => {
    const { id } = message;
    const busy = memory.busy(id);
    const canEdit =
      !!inbox.takeBack &&
      (memory.copy(thread, id) ||
        (message.text &&
          !message.attachmentCount &&
          !message.imageCount &&
          !message.noteIds.length));
    return {
      id,
      busy,
      text:
        message.text ||
        (message.imageCount
          ? `${message.imageCount} ${message.imageCount === 1 ? "image" : "images"}`
          : "Attached context"),
      afterTurn: !!message.afterTurn || !steer,
      edit: canEdit ? (origin: HTMLElement) => void run(message, "edit", origin) : undefined,
      sendNow:
        message.afterTurn && working && steer && inbox.sendNow
          ? (origin: HTMLElement) => void run(message, "now", origin)
          : undefined,
      remove: inbox.takeBack
        ? (origin: HTMLElement) => void run(message, "remove", origin)
        : undefined,
    };
  });
  return { working, steer, queue, rows };
}
