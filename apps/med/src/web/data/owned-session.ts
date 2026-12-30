import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  agentOptionsSchema,
  agentPresetSchema,
  applyOwnedStreamEvent,
  ownedStateSchema,
  sessionForkedSchema,
  type AgentChoices,
  type AgentOptions,
  type AgentPreset,
  type OwnedAction,
  type OwnedSetting,
  type OwnedState,
  type SessionFork,
} from "../../shared/owned-session";
import { readBrowserToken } from "./auth";
import { createApi } from "./api";
import { browserFetch } from "./live";
import { readServerEvents } from "./sse";
import { reconnectPause } from "./reconnect";

const RECOMMENDED = /\s*\(recommended\)$/i;

/**
 * An agent's option as its menu shows it. Claude Code marks the model that it
 * recommends in the model's name, "Default (recommended)": the menu shows
 * the name without the mark, and the mark as a badge.
 */
export function optionChoice(option: OwnedSetting["options"][number]) {
  const recommended = RECOMMENDED.test(option.name);
  return {
    value: option.value,
    label: recommended ? option.name.replace(RECOMMENDED, "") : option.name,
    ...(recommended ? { badge: "Recommended" } : {}),
    ...(option.description ? { description: option.description } : {}),
  };
}

/** The agents that Med can start on this computer, once `enabled`. */
export function useAgentPresets(enabled: boolean, fetcher: typeof fetch = browserFetch) {
  return useAgentPresetRequest(enabled, fetcher).agents;
}

/** A full page can offer a retry without losing the task being written. */
export function useAgentPresetRequest(enabled: boolean, fetcher: typeof fetch = browserFetch) {
  const [attempt, retry] = useState(0);
  const [failure, setFailure] = useState<number>();
  const [agents, setAgents] = useState<AgentPreset[] | null>(null);
  useEffect(() => {
    if (!enabled || agents) return;
    const controller = new AbortController();
    createApi(fetcher, readBrowserToken())
      .json("/api/agents", z.object({ agents: z.array(agentPresetSchema) }), {
        signal: controller.signal,
      })
      .then((result) => setAgents(result.agents))
      .catch(() => {
        if (!controller.signal.aborted) setFailure(attempt);
      });
    return () => controller.abort();
  }, [enabled, agents, fetcher, attempt]);
  return { agents, failed: !agents && failure === attempt, retry: () => retry((n) => n + 1) };
}

/**
 * The model and effort for a new session: the last choice where the agent
 * still offers it, or Med's default. An effort shows only where the model has
 * efforts.
 */
export function sessionChoices(options: AgentOptions | undefined, last: AgentChoices = {}) {
  const pick = (options: { value: string }[], value: string | undefined, fallback: string) =>
    options.some((option) => option.value === value) ? value! : fallback;
  const model = options?.model && pick(options.model.options, last.model, options.model.value);
  const levels = model ? options?.efforts?.[model] : undefined;
  const efforts =
    options?.effort?.options.filter(
      (option) => !options.efforts || option.value === "default" || levels?.includes(option.value),
    ) ?? [];
  const effort = efforts.some((option) => option.value !== "default")
    ? pick(efforts, last.effort, pick(efforts, options!.effort!.value, efforts[0]!.value))
    : undefined;
  return { model, effort, efforts };
}

// Kept for the window: Claude Code answers in about a second the first time.
const agentOptions = new Map<string, AgentOptions>();

/** The models and efforts that an agent offers for a new session. */
export function useAgentOptions(preset: string | undefined, fetcher: typeof fetch = browserFetch) {
  return useAgentOptionRequest(preset, fetcher).options;
}

/** A draft may require a specific model. A failed lookup must not leave
 * it waiting forever or silently turn it into a request for the default. */
export function useAgentOptionRequest(
  preset: string | undefined,
  fetcher: typeof fetch = browserFetch,
) {
  const [{ preset: shown, attempt }, lookup] = useState({ preset, attempt: 0 });
  if (shown !== preset) lookup({ preset, attempt: attempt + 1 });
  const [response, setResponse] = useState<{
    preset: string;
    attempt: number;
    options?: AgentOptions;
  }>();
  useEffect(() => {
    if (!preset) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setResponse({ preset, attempt });
      controller.abort();
    }, 25_000);
    createApi(fetcher, readBrowserToken())
      .json(`/api/agents/${encodeURIComponent(preset)}/choices`, agentOptionsSchema, {
        signal: controller.signal,
      })
      .then((options) => {
        if (controller.signal.aborted) return;
        agentOptions.set(preset, options);
        setResponse({ preset, attempt, options });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResponse({ preset, attempt });
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [preset, fetcher, attempt]);
  const result =
    response?.preset === preset && response?.attempt === attempt ? response : undefined;
  return {
    // Cache only the first paint. A later visit must confirm a saved
    // choice, even if it returns to this preset before the other one loads.
    options: result ? result.options : preset ? agentOptions.get(preset) : undefined,
    verified: !!result?.options,
    failed: !!result && !result.options,
    retry: () => lookup({ preset, attempt: attempt + 1 }),
  };
}

export interface OwnedSession {
  /** Null until the host answers, and for a session that Med does not run. */
  state: OwnedState | null;
  /** A reconnect requested by the workspace has yet to return a snapshot. */
  refreshing?: boolean;
  act(action: OwnedAction): Promise<void>;
}

/** The thread is the session's: its key names it. */
const ownedPath = (threadId: string) => `/api/sessions/${encodeURIComponent(threadId)}/owned`;

/** Sends an action to a session that Med runs, such as the answer to its question. */
export function sendOwnedAction(
  threadId: string,
  action: OwnedAction,
  fetcher: typeof fetch = browserFetch,
) {
  return createApi(fetcher, readBrowserToken()).json(ownedPath(threadId), ownedStateSchema, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(action),
    // Codex can first await the turn ID and then the settings receipt.
    ...(action.action === "setting" ? { signal: AbortSignal.timeout(25_000) } : {}),
  });
}

/**
 * Fork from here: a new thread on the session's checkout, whose Claude Code
 * session starts from this one's history up to reply `at`, with its model and
 * effort. It answers with the new thread, which the caller opens.
 */
export function forkSession(
  threadId: string,
  fork: SessionFork,
  fetcher: typeof fetch = browserFetch,
) {
  return createApi(fetcher, readBrowserToken()).json(
    `/api/sessions/${encodeURIComponent(threadId)}/fork`,
    sessionForkedSchema,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(fork),
    },
  );
}

/**
 * A session that Med runs: its status, settings, commands, and the question
 * that waits for the user. A session that Med only reads has no state. A new
 * `generation` asks again, as when Med resumes a session that it only read.
 */
export function useOwnedSession(
  threadId: string,
  fetcher: typeof fetch = browserFetch,
  generation = "",
): OwnedSession {
  const [state, setState] = useState<{
    id: string;
    generation: string;
    value: OwnedState | null;
  } | null>(null);
  // An action's HTTP snapshot can arrive after a newer complete state
  // from another window. Streaming text alone cannot confirm an action.
  const revision = useRef(0);
  const path = ownedPath(threadId);
  const sessionId = threadId;
  useEffect(() => {
    revision.current++;
    const controller = new AbortController();
    const { signal } = controller;
    const api = createApi(fetcher, readBrowserToken());
    void (async () => {
      let attempt = 0;
      while (!signal.aborted) {
        try {
          const response = await api.stream(`${path}/events`, signal);
          if (signal.aborted) return;
          // Med does not run this session; its thread comes from the transcript only.
          if (response.status === 404) return setState({ id: sessionId, generation, value: null });
          if (!response.ok || !response.body) throw new Error("The session stream closed.");
          attempt = 0;
          await readServerEvents(
            response.body,
            (event) => {
              if (signal.aborted) return;
              if (event.event !== "state" && event.event !== "streaming") return;
              if (event.event === "state") revision.current++;
              setState((current) => {
                const base =
                  current?.id === sessionId && current.generation === generation
                    ? (current.value ?? undefined)
                    : undefined;
                const next = applyOwnedStreamEvent(base, event);
                return next ? { id: sessionId, generation, value: next } : current;
              });
            },
            signal,
            1024 * 1024,
          );
        } catch {
          if (signal.aborted) return;
        }
        await reconnectPause(attempt++, signal);
      }
    })();
    return () => controller.abort();
    // A new generation follows the session again.
  }, [path, sessionId, fetcher, generation]);
  const act = useCallback(
    async (action: OwnedAction) => {
      const before = ++revision.current;
      const value = await sendOwnedAction(threadId, action, fetcher);
      if (before === revision.current) setState({ id: sessionId, generation, value });
    },
    [threadId, sessionId, fetcher, generation],
  );
  const fresh = state?.id === sessionId && state.generation === generation;
  return { state: fresh ? state.value : null, refreshing: !fresh, act };
}
