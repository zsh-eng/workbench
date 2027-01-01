import { codexDesktopApp } from "../shared/found-sessions";
import { agentExchange } from "../shared/agent-session";
import { codexInput } from "../shared/codex-input";
import { isAbsolute } from "node:path";
import type { SessionEvent } from "../shared/agent-session";
import type { SessionInfo } from "./session-search";
import type { RunnableAgent } from "./owned-sessions";
import { agentEnvironment } from "./owned-sessions";
import { probeServer } from "./codex-runner";
import { userHome } from "./service/discover";
import { HostError } from "./runtime/errors";
import type { JsonRpc } from "./json-rpc";

type Item = {
  tool?: string;
  prompt?: string | null;
  receiverThreadIds?: string[];
  phase?: string;
  type: string;
  id: string;
  text?: string;
  content?: { type: string; text?: string }[];
  startedAtMs?: number;
  command?: string;
  status?: string;
};
type Turn = { id: string; status: string; items: Item[]; startedAt?: number; completedAt?: number };
type Summary = {
  id: string;
  cwd: string;
  preview: string;
  name?: string;
  updatedAt: number;
  createdAt: number;
  source?: unknown;
  originator?: string;
};
type Page<T> = { data: T[]; nextCursor?: string | null };
const valid = (s: string) => typeof s === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(s);
const unavailable = () =>
  new HostError(
    "codex-history",
    "Codex could not read this conversation. Check your local Codex installation and try again.",
    409,
  );

function eventsFor(turn: Turn): SessionEvent[] {
  const events: SessionEvent[] = [];
  const at = (turn.startedAt ?? turn.completedAt ?? 0) * 1000;
  for (const item of turn.items) {
    const time = item.startedAtMs ?? at;
    const messageId = turn.id + ":" + item.id;
    if (item.type === "userMessage") {
      for (const content of codexInput(item.content ?? [], true))
        events.push({
          at: time,
          update: { sessionUpdate: "user_message_chunk", messageId, content },
        });
    } else if (item.type === "agentMessage" && item.text) {
      events.push({
        at: time,
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId,
          ...(item.phase === "commentary" && { _meta: { med: { commentary: true } } }),
          content: { type: "text", text: item.text.slice(0, 65536) },
        },
      });
    } else if (item.type === "collabAgentToolCall" && item.tool) {
      const messaging = ["sendInput", "sendMessage", "followupTask"].includes(item.tool);
      const targets = item.receiverThreadIds ?? [];
      const peer = targets.length > 1 ? `${targets.length} agents` : "agent";
      const title = item.tool.replace(/[A-Z]/g, (letter) => " " + letter.toLowerCase());
      events.push({
        at: time,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: messageId,
          title: title[0]!.toUpperCase() + title.slice(1),
          kind: "other",
          status:
            item.status === "inProgress"
              ? "in_progress"
              : item.status === "completed"
                ? "completed"
                : "failed",
          _meta: {
            med: {
              tool: "Agent",
              ...(messaging && {
                exchange: agentExchange(
                  "to",
                  peer,
                  item.prompt ?? undefined,
                  targets.length ? JSON.stringify(targets) : "",
                ),
              }),
            },
          },
        },
      });
    } else if (item.type === "commandExecution" && item.command) {
      events.push({
        at: time,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: messageId,
          title: item.command.slice(0, 512),
          kind: "execute",
          status: item.status === "failed" ? "failed" : "completed",
          rawInput: { command: item.command.slice(0, 65536) },
        },
      });
    }
  }
  if (
    turn.status === "completed" &&
    valid(turn.id) &&
    events.some(
      (e) => e.update.sessionUpdate === "agent_message_chunk" && !e.update._meta?.med?.commentary,
    )
  )
    events.push({
      at: turn.completedAt ? turn.completedAt * 1000 : at,
      update: {
        sessionUpdate: "session_info_update",
        _meta: { med: { completedTurnId: turn.id } },
      },
    });
  return events;
}

// Index reads never attach a writer or start a model. Keep provider cursors
// opaque and scoped to a thread. The existing page API uses numeric handles.
export function createCodexHistory(agent: () => Promise<RunnableAgent | undefined>) {
  const cursors = new Map<number, { id: string; cursor: string }>();
  let next = Number.MAX_SAFE_INTEGER;
  async function run<T>(read: (rpc: JsonRpc) => Promise<T>, timeout = 8000) {
    const cli = await agent();
    if (!cli) return undefined;
    const env = agentEnvironment();
    // A test or secondary home must never query the primary account.
    if (process.env.MED_HOME_DIR && userHome() !== env.HOME) {
      env.HOME = userHome();
      env.CODEX_HOME = userHome() + "/.codex";
    }
    return probeServer(cli, userHome(), env, timeout, read);
  }
  async function list(): Promise<SessionInfo[]> {
    const rows: SessionInfo[] = [];
    await run(async (rpc) => {
      for (const archived of [false, true]) {
        const seen = new Set<string>();
        let cursor: string | undefined;
        do {
          const page: Page<Summary> = await rpc.request("thread/list", {
            archived,
            modelProviders: [],
            limit: 100,
            cursor,
          });
          for (const t of page.data) {
            const title = t.name?.trim() || t.preview?.trim().split("\n")[0];
            if (
              !title ||
              !valid(t.id) ||
              !t.cwd ||
              !isAbsolute(t.cwd) ||
              !Number.isFinite(t.updatedAt) ||
              !Number.isFinite(t.createdAt)
            )
              continue;
            if (typeof t.source === "object" && t.source && "subAgent" in t.source) continue;
            rows.push({
              agent: "codex",
              application: codexDesktopApp(t.originator),
              id: t.id,
              cwd: t.cwd,
              title: title.slice(0, 200),
              text: t.preview?.slice(0, 2000),
              mtimeMs: t.updatedAt * 1000,
              createdAt: t.createdAt * 1000,
              ...(archived ? { archived: true } : {}),
            });
          }
          cursor = page.nextCursor ?? undefined;
          if (!cursor || seen.has(cursor)) break;
          seen.add(cursor);
        } while (seen.size < 100);
      }
      return true;
    }, 3500);
    return rows;
  }
  async function page(
    id: string,
    before?: number,
    read?: { all?: boolean; last?: number; signal: AbortSignal },
  ) {
    const token = before === undefined ? undefined : cursors.get(before);
    if (before !== undefined && token?.id !== id) throw unavailable();
    const result = await run(async (rpc) => {
      const batches: SessionEvent[][] = [];
      let count = 0;
      let cursor = token?.cursor;
      let loaded = 0;
      const seen = new Set<string>();
      do {
        read?.signal.throwIfAborted();
        if (cursor) seen.add(cursor);
        const p: Page<Turn> = await rpc.request("thread/turns/list", {
          threadId: id,
          itemsView: "full",
          limit: 20,
          sortDirection: "desc",
          cursor,
        });
        loaded += p.data.length;
        const earlier = p.data.reverse().flatMap(eventsFor);
        batches.push(earlier);
        count += earlier.length;
        cursor = p.nextCursor ?? undefined;
        if (cursor && seen.has(cursor)) throw unavailable();
      } while (cursor && seen.size < 100 && (!count || read?.all || loaded < (read?.last ?? 0)));
      if (!count) throw unavailable();
      const events = batches.reverse().flat();
      let start = 0;
      if (cursor) {
        start = next--;
        cursors.set(start, { id, cursor });
        if (cursors.size > 512) cursors.delete(cursors.keys().next().value!);
      }
      return { events, start };
    });
    if (!result) throw unavailable();
    return result;
  }
  // Adoption verifies an index-only thread before keeping it. Hand that
  // first page to the immediately following stream exactly once, so opening
  // it does not start another Codex process to repeat the same read.
  let verified: { id: string; page: Awaited<ReturnType<typeof page>> } | undefined;
  async function verify(id: string) {
    const entry = { id, page: await page(id) };
    verified = entry;
    setTimeout(() => {
      if (verified === entry) verified = undefined;
    }, 2000).unref();
  }
  async function firstPage(id: string) {
    if (verified?.id !== id) return page(id);
    const first = verified.page;
    verified = undefined;
    return first;
  }

  async function fork(id: string, at: string) {
    const forked = await run(async (rpc) => {
      const { thread } = await rpc.request<{ thread: { id: string; turns: Turn[] } }>(
        "thread/fork",
        { threadId: id, lastTurnId: at },
      );
      // Older app servers may silently ignore lastTurnId. Never present a
      // full copy as a branch through a selected reply.
      const last = thread.turns.at(-1);
      if (!valid(thread.id) || thread.id === id || last?.id !== at || last.status !== "completed")
        return;
      return thread.id;
    }, 15000);
    if (!forked)
      throw new HostError(
        "codex-fork",
        "Codex could not fork at this reply. Choose a completed turn and check your Codex version.",
        409,
      );
    return forked;
  }
  return { list, page, verify, firstPage, fork };
}
