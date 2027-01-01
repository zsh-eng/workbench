import { useEffect, useLayoutEffect, useRef, useMemo, useState, useSyncExternalStore } from "react";
import type { Thread } from "@/shared/threads";
import { sessionSnapshotToStreamStore } from "@/v2/app/daemon-adapter";
import type { TriggerOption } from "@/v2/behaviors/token-input";
import { useStreamedReplies } from "@/web/components/session/streamed-replies";
import { useAgentInbox } from "@/web/data/agent-inbox";
import { browserFetch } from "@/web/data/live";
import { useOwnedSession } from "@/web/data/owned-session";
import {
  followSession,
  keptSessionStore,
  keptPages,
  loadSessionPage,
  prependPage,
  type SessionStreamState,
} from "@/web/data/session-stream";
import { useThreadUsage } from "@/web/data/thread-usage";

const EMPTY_SNAPSHOT = { items: [], plan: [], running: false, toolCalls: 0 };
const NOOP_SUBSCRIBE = () => () => {};
const NOOP_FETCH: typeof fetch = () => Promise.resolve(new Response(null, { status: 404 }));

/**
 * A thread's live session: its transcript stream, the session that Med runs,
 * the agent inbox, and the spend, as the state that `SessionThreadView` draws.
 * `commands` is the session's slash commands, for the composer.
 */
export function useThreadSession(thread: Thread, refreshSettings = 0) {
  const isSession = thread.kind === "session";
  const sessionFetch = isSession ? browserFetch : NOOP_FETCH;
  const sessionStore = useMemo(
    () => (isSession ? keptSessionStore(thread.id) : null),
    [isSession, thread.id],
  );
  const sessionSnapshot = useSyncExternalStore(
    sessionStore ? sessionStore.subscribe : NOOP_SUBSCRIBE,
    sessionStore ? sessionStore.getSnapshot : () => EMPTY_SNAPSHOT,
  );
  // The stream's state with the store that it is for: another thread's state, or
  // one from before the thread stopped being a session, counts as none.
  const [conn, setConn] = useState<{
    store: typeof sessionStore;
    state: SessionStreamState;
  } | null>(null);
  const streamConn = sessionStore && conn?.store === sessionStore ? conn.state : null;

  useEffect(() => {
    if (!sessionStore) return;
    const controller = new AbortController();
    void followSession(
      thread.id,
      sessionStore,
      (state) => setConn({ store: sessionStore, state }),
      controller.signal,
      browserFetch,
    );
    return () => controller.abort();
  }, [sessionStore, thread.id]);

  // Non-session (review-only) threads receive NOOP_FETCH so zero network calls fire.
  const inbox = useAgentInbox(isSession ? thread.id : null, browserFetch);
  // A first reply can resume a transcript that returned 404 for /owned.
  // Start following the runner at that boundary, without opening a second
  // stream on the initial inbox snapshot or for each message.
  const running = inbox.state ? inbox.state.owned.length > 0 : null;
  const [presence, remember] = useState({ running, generation: 0 });
  if (running !== null && running !== presence.running)
    remember({ running, generation: presence.generation + (presence.running === null ? 0 : 1) });
  const owned = useOwnedSession(
    thread.id,
    sessionFetch,
    `${presence.generation}:${refreshSettings}`,
  );
  const usage = useThreadUsage(
    thread.id,
    `${sessionSnapshot.items.length}:${thread.updatedAt}`,
    sessionFetch,
  );

  // The session's slash commands as trigger options (`meta` is the TokenInput menu's detail).
  // They are this thread's own state: with no thread, or another, there are none to go stale.
  const sessionCommands = owned.state?.commands;
  const commands = useMemo<readonly TriggerOption[]>(
    () =>
      (sessionCommands ?? []).slice(0, 20).map((cmd) => ({
        id: `cmd:${cmd.name}`,
        kind: "command",
        label: `/${cmd.name}`,
        value: `/${cmd.name}`,
        meta: cmd.description,
      })),
    [sessionCommands],
  );

  const agentLabel =
    owned.state?.name ??
    thread.session?.name ??
    (thread.agent === "codex" ? "Codex" : thread.agent === "pi" ? "Pi" : "Claude");

  // Keep partial paragraphs, but drop a live copy as soon as its transcript arrives.
  const streamingReplies = useStreamedReplies(
    sessionSnapshot.items,
    owned.state?.streaming,
    "partial",
  );
  const loaded = sessionStore && keptPages(sessionStore);
  const start =
    loaded && loaded.generation === streamConn?.generation ? loaded.start : streamConn?.start;
  const truncated = start === undefined ? streamConn?.truncated : start > 0;
  // A first empty inbox changes no turns. Rebuilding the transcript here
  // can interrupt the first scroll while a late diagram is being measured.
  const sentMessages = inbox.state?.messages.length ? inbox.state.messages : undefined;
  const stream = useMemo(
    () =>
      sessionSnapshotToStreamStore(thread.id, sessionSnapshot, {
        streamingReplies,
        agentLabel,
        ownedStatus: owned.state?.status,
        sentMessages,
        truncated,
      }),
    [
      thread.id,
      sessionSnapshot,
      streamingReplies,
      owned.state?.status,
      agentLabel,
      sentMessages,
      truncated,
    ],
  );
  // A count of the stream's changes, for the thread view's scroll anchor. It
  // is state that follows `stream` in render: a ref that counts inside
  // `useMemo` also counts the renders that React throws away.
  const [counted, setCounted] = useState({ stream, seq: 1 });
  const seq = counted.stream === stream ? counted.seq : counted.seq + 1;
  if (counted.stream !== stream) setCounted({ stream, seq });
  const streamState = useMemo(() => ({ ...stream, seq }), [stream, seq]);

  const earlier = useEarlierPage(thread, sessionStore, streamConn, start);
  return {
    earlier,
    items: sessionSnapshot.items,
    isSession,
    streamConn,
    owned,
    inbox,
    usage,
    agentLabel,
    commands,
    streamState,
  };
}

/** A page belongs to one live view. Never insert a late response after a reset or switch. */
function useEarlierPage(
  thread: Thread,
  store: ReturnType<typeof keptSessionStore> | null,
  conn: SessionStreamState | null,
  start: number | undefined,
) {
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const request = useRef<AbortController | null>(null);
  const generation = conn?.generation;
  const [view, setView] = useState(generation);
  if (view !== generation) {
    setView(generation);
    setState("idle");
  }
  useLayoutEffect(() => {
    return () => {
      request.current?.abort();
      request.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a first view invalidates any in-flight history page.
  }, [generation, store]);
  if (!store || conn?.status !== "live" || thread.agent === "acp") return;
  if (!start) return;
  return {
    state,
    async load() {
      if (request.current) return;
      const controller = new AbortController();
      request.current = controller;
      setState("loading");
      try {
        const page = await loadSessionPage(thread.id, start, (url, init) =>
          browserFetch(url, { ...init, signal: controller.signal }),
        );
        if (controller.signal.aborted) return;
        prependPage(store, page);
        setState("idle");
      } catch {
        if (!controller.signal.aborted) setState("failed");
      } finally {
        if (request.current === controller) request.current = null;
      }
    },
  };
}
