import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  agentInboxStateSchema,
  agentMessageSchema,
  type AgentInboxState,
  type AgentMessage,
  type AgentMessageInput,
  type SessionPlace,
} from "../../shared/agent-inbox";
import type { ContentBlock } from "../../shared/agent-session";
import type { SessionItem } from "./session-store";
import { readBrowserToken } from "./auth";
import { createApi } from "./api";
import { browserFetch } from "./live";
import { readServerEvents } from "./sse";
import { reconnectPause } from "./reconnect";

/** Follows a review's messages to its agents, its drafts, and who waits. */
async function followInbox(
  threadId: string,
  onState: (state: AgentInboxState) => void,
  signal: AbortSignal,
  fetcher: typeof fetch,
) {
  const api = createApi(fetcher, readBrowserToken());
  let attempt = 0;
  while (!signal.aborted) {
    try {
      const response = await api.stream(
        `/api/sessions/${encodeURIComponent(threadId)}/agent/events`,
        signal,
      );
      if (response.status === 404) return;
      if (!response.ok || !response.body) throw new Error("The inbox stream closed.");
      attempt = 0;
      await readServerEvents(
        response.body,
        (event) => {
          if (event.event !== "state") return;
          const parsed = agentInboxStateSchema.safeParse(JSON.parse(event.data));
          if (parsed.success) onState(parsed.data);
        },
        signal,
        4 * 1024 * 1024,
      );
    } catch {
      if (signal.aborted) return;
    }
    await reconnectPause(attempt++, signal);
  }
}

export interface AgentInbox {
  state: AgentInboxState | null;
  send(input: AgentMessageInput, signal?: AbortSignal): Promise<AgentMessage>;
  /** Takes back a queued message that the agent has not had, and returns it. */
  takeBack?(id: string): Promise<AgentMessage>;
  /** Send now on a queued message: the agent takes it at its next step, not
   * at its turn's end. */
  sendNow?(id: string): Promise<void>;
  /** Deletes comments that wait in the message box, from wherever they are. */
  deleteComments?(ids: string[]): Promise<void>;
}

/** A thread's agent inbox while `threadId` is set. */
export function useAgentInbox(
  threadId: string | null,
  fetcher: typeof fetch = browserFetch,
): AgentInbox {
  const [state, setState] = useState<{ id: string; value: AgentInboxState } | null>(null);
  // A slow POST can outlive the next inbox event, even the delivery of
  // that same message. Its acknowledgment still belongs to the caller.
  const revision = useRef(0);
  useEffect(() => {
    revision.current++;
    if (!threadId) return;
    const controller = new AbortController();
    void followInbox(
      threadId,
      (value) => {
        if (controller.signal.aborted) return;
        revision.current++;
        setState({ id: threadId, value });
      },
      controller.signal,
      fetcher,
    );
    return () => controller.abort();
  }, [threadId, fetcher]);
  // A process releasing its writer lock produces no inbox event. Only
  // recheck while this externally held conversation is on screen.
  const external = state?.id === threadId && Object.keys(state.value.elsewhere).length > 0;
  useEffect(() => {
    if (!threadId || !external) return;
    const controller = new AbortController();
    let checking = false;
    let delay = 4000;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (checking || document.hidden) return;
      checking = true;
      const version = revision.current;
      try {
        const value = await createApi(fetcher, readBrowserToken()).json(
          `/api/sessions/${encodeURIComponent(threadId)}/agent?presence`,
          agentInboxStateSchema.pick({ elsewhere: true, resumable: true }),
          { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) },
        );
        if (
          !controller.signal.aborted &&
          revision.current === version &&
          !Object.keys(value.elsewhere).length
        ) {
          revision.current++;
          setState((current) =>
            current?.id === threadId
              ? { id: threadId, value: { ...current.value, ...value } }
              : current,
          );
        }
      } catch {
        // Keep the draft and retry while visible.
      } finally {
        checking = false;
      }
    };
    const tick = async () => {
      await check();
      delay = Math.min(delay * 2, 30000);
      if (!controller.signal.aborted) timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, delay);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [external, threadId, fetcher]);
  const send = useCallback(
    async (input: AgentMessageInput, signal?: AbortSignal) => {
      if (!threadId) throw new Error("This thread has no agent session.");
      const api = createApi(fetcher, readBrowserToken());
      const request = ++revision.current;
      const result = await api.json(
        `/api/sessions/${encodeURIComponent(threadId)}/agent/messages`,
        z.object({ message: agentMessageSchema, state: agentInboxStateSchema }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
          signal,
        },
      );
      if (request === revision.current) setState({ id: threadId, value: result.state });
      return result.message;
    },
    [threadId, fetcher],
  );
  const takeBack = useCallback(
    async (id: string) => {
      if (!threadId) throw new Error("This thread has no agent session.");
      const api = createApi(fetcher, readBrowserToken());
      const request = ++revision.current;
      const result = await api.json(
        `/api/sessions/${encodeURIComponent(threadId)}/agent/take`,
        z.object({ message: agentMessageSchema, state: agentInboxStateSchema }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (request === revision.current) setState({ id: threadId, value: result.state });
      return result.message;
    },
    [threadId, fetcher],
  );
  const sendNow = useCallback(
    async (id: string) => {
      if (!threadId) throw new Error("This thread has no agent session.");
      const api = createApi(fetcher, readBrowserToken());
      const request = ++revision.current;
      const result = await api.json(
        `/api/sessions/${encodeURIComponent(threadId)}/agent/send-now`,
        z.object({ state: agentInboxStateSchema }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (request === revision.current) setState({ id: threadId, value: result.state });
    },
    [threadId, fetcher],
  );
  const deleteComments = useCallback(
    async (ids: string[]) => {
      if (!threadId) throw new Error("This thread has no agent session.");
      const api = createApi(fetcher, readBrowserToken());
      const request = ++revision.current;
      const result = await api.json(
        `/api/sessions/${encodeURIComponent(threadId)}/agent/delete-comments`,
        z.object({ state: agentInboxStateSchema }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids }),
        },
      );
      if (request === revision.current) setState({ id: threadId, value: result.state });
    },
    [threadId, fetcher],
  );
  return {
    state: state && state.id === threadId ? state.value : null,
    send,
    takeBack,
    sendNow,
    deleteComments,
  };
}

const textOf = (item: SessionItem) =>
  item.kind === "user"
    ? item.content.map((block) => (block.type === "text" ? block.text : "")).join("")
    : "";

/**
 * A message from Med as the thread shows it. `sending` is the browser's own
 * copy while the host has not answered; a failed send can go again.
 */
export type SentMessage = Omit<AgentMessage, "delivery"> & {
  delivery: AgentMessage["delivery"] | "sending";
  retry?(): void;
  discard?(): void;
  /** A queued message: back into the message box, or gone, or into the
   * turn that runs, where the agent can take one (Send now). */
  edit?(): void;
  remove?(): void;
  sendNow?(): void;
};

/** Where another process has this session open, if one does. */
export const openIn = (state: AgentInboxState | null | undefined, sessionId: string) =>
  state && Object.hasOwn(state.elsewhere, sessionId) ? state.elsewhere[sessionId] : undefined;

/** How Med names where another process has a session open. */
export const SESSION_PLACES: Record<SessionPlace, { open: string }> = {
  terminal: { open: "in a terminal" },
  "claude-app": { open: "in the Claude app" },
  "other-app": { open: "in another app" },
};

/** Only strip the extra context the host actually sends (server.ts).
 * Two prompts may share a prefix, a paragraph, or even a Markdown rule. */
function matchesBody(text: string, message: SentMessage, messages: SentMessage[]) {
  const prompt = message.text.trim();
  if (prompt && text === prompt) return true;
  if (prompt && !text.startsWith(prompt + "\n\n")) return false;
  const extra = prompt ? text.slice(prompt.length + 2) : text;
  if (message.noteIds.length && extra.startsWith("# Comments on ")) {
    const comment = message.comments?.[0]?.text;
    return comment ? extra.includes(comment) : !!prompt;
  }
  if (!prompt) return false;
  if (message.attachmentCount && extra.startsWith("## ")) return true;
  if (message.imageFile && extra.startsWith("## Images\n"))
    return hasImage(extra, message.imageFile);
  // The inbox delivers a batch as one turn with a shared receipt time.
  if (!message.deliveredAt || !extra.startsWith("---\n\n")) return false;
  const rest = extra.slice(5);
  return messages.some(
    (other) =>
      other !== message &&
      other.deliveredAt === message.deliveredAt &&
      (other.text
        ? rest === other.text || rest.startsWith(other.text + "\n\n")
        : other.imageFile
          ? hasImage(rest, other.imageFile)
          : other.noteIds.length > 0 && rest.startsWith("# Comments on ")),
  );
}

function hasImage(text: string, file: string) {
  return text.split("\n").some((line) => line.startsWith("- ") && line.endsWith("/" + file));
}

/** A queued message has no transcript copy. Short follow-ups like "Continue"
 * must stay editable even when the preceding prompt contains the same text. */
function transcriptCopy(
  items: SessionItem[],
  message: SentMessage,
  sentAt: number,
  imageOnly: boolean,
  messages: SentMessage[],
) {
  if (message.queued && message.delivery === "pending") return -1;
  if (imageOnly && message.delivery !== "delivered") return -1;
  const delivered = Date.parse(message.deliveredAt ?? message.createdAt);
  let rounded = -1;
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    if (item.kind !== "user" || item.sent || item.at < sentAt - 1000) continue;
    if (rounded >= 0 && item.at > delivered + 5000) return rounded;
    const text = textOf(item).trim();
    if (!imageOnly) {
      if (!matchesBody(text, message, messages)) continue;
    } else if (message.imageFile) {
      // A saved image has a generated file name. Match the entire name,
      // and leave prompts combined with other requests alone.
      if (
        !text.startsWith("## Images\n") ||
        text.includes("\n\n---\n\n") ||
        !hasImage(text, message.imageFile)
      )
        continue;
    } else if (
      item.at > delivered + 5000 ||
      text ||
      item.content.filter((block) => block.type === "image").length !== message.imageCount
    )
      continue;
    // Some transcripts truncate times to seconds. For a repeated plain
    // prompt prefer the copy after submission. When the earlier row already
    // has our context, a later Markdown heading cannot displace it.
    if (item.at >= sentAt || text !== message.text.trim()) return index;
    if (rounded < 0) rounded = index;
  }
  return rounded;
}

/**
 * The thread with the messages sent from Med.
 *
 * A message joins the thread where the agent took it, not where the user
 * sent it: an agent that works takes a message only when it waits again, so
 * the send time could split its turn. A message that the agent has not taken
 * waits at the end and starts no turn. When the agent's own copy is in the
 * thread, as for a session that Med runs or a Codex queue, that copy stays,
 * with Med's text and comments.
 */
export function withSentMessages(
  items: SessionItem[],
  messages: SentMessage[],
  { truncated = false }: { truncated?: boolean } = {},
) {
  if (!messages.length) return items;
  const merged = [...items];
  const waiting: SessionItem[] = [];
  let earliest = Number.POSITIVE_INFINITY;
  if (truncated) {
    for (const item of items) if (item.at > 0 && item.at < earliest) earliest = item.at;
  }
  // A transcript timestamp can follow the host's receipt by a few ms.
  // Keep the remaining messages in that batch after its first prompt.
  const batchTimes = new Map<string, number>();
  for (const message of messages) {
    const sentAt = Date.parse(message.createdAt);
    const imageOnly = !!message.imageCount && !message.text && !message.noteIds.length;
    const content: ContentBlock[] =
      message.text || !message.comments?.length
        ? [
            {
              type: "text",
              text:
                message.text ||
                (imageOnly
                  ? `${message.imageCount} ${message.imageCount === 1 ? "image" : "images"}`
                  : "") ||
                `${message.noteIds.length} ${message.noteIds.length === 1 ? "comment" : "comments"}`,
            },
          ]
        : [];
    const copy = transcriptCopy(merged, message, sentAt, imageOnly, messages);
    if (copy >= 0) {
      const own = merged[copy] as Extract<SessionItem, { kind: "user" }>;
      if (message.deliveredAt) batchTimes.set(message.deliveredAt, own.at);
      merged[copy] = {
        ...own,
        content:
          imageOnly && !message.imageFile
            ? own.content
            : [...own.content.filter((block) => block.type === "image"), ...content],
        sent: message,
      };
      continue;
    }
    const taken = message.delivery === "delivered";
    const itemAt =
      taken && message.deliveredAt
        ? (batchTimes.get(message.deliveredAt) ?? Date.parse(message.deliveredAt))
        : sentAt;
    // When only the tail of a long transcript is loaded, older delivered
    // messages belong to earlier unloaded pages; splicing them above the tail
    // creates a stack of user prompts without their assistant replies.
    if (taken && truncated && Number.isFinite(earliest) && itemAt < earliest - 1000) continue;
    const item: SessionItem = {
      kind: "user",
      id: `med-${message.id}`,
      at: itemAt,
      content,
      sent: message,
      ...(taken ? {} : { queued: true }),
    };
    if (!taken) {
      waiting.push(item);
      continue;
    }
    let index = merged.length;
    while (index > 0 && merged[index - 1]!.at > item.at) index--;
    merged.splice(index, 0, item);
  }
  return waiting.length ? [...merged, ...waiting.sort((a, b) => a.at - b.at)] : merged;
}
