import { open, readdir, stat, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { SessionEvent, SessionUpdate, ToolCallContent } from "../shared/agent-session";
import { createClaudeTranscriptReader } from "../shared/agent-session-claude";
import { createCodexRolloutReader } from "../shared/agent-session-codex";
import { createPiTranscriptReader } from "../shared/agent-session-pi";
import type { AgentSession } from "../shared/saved-review";
import { userHome } from "./service/discover";
import { summarizeTurn } from "./thread-turns";

/** The first view reads at most this much of the end of a transcript. Claude
 * Code transcripts of long sessions reach hundreds of megabytes. */
export const TAIL_BYTES = 8 * 1024 * 1024;
/** A first view starts with this much of the end, and reaches four times
 * further back each time until its text fills FIRST_LINES. */
const FIRST_BYTES = 256 * 1024;
/** About three screens of a thread: one that opens shorter loads earlier work
 * at once, which moves it (`EARLIER_SCREENS` in SessionThread). */
const FIRST_LINES = 150;
/** A long prompt folds to this many lines (`PROMPT_FOLD` in the browser). */
const PROMPT_LINES = 16;
/** Limits for one update on the wire; larger output is cut. */
const MAX_TEXT = 64 * 1024;
const MAX_DIFF = 512 * 1024;
/** How often a followed transcript is checked for new lines. */
const POLL_MS = 400;

/** Claude Code keeps each session in ~/.claude/projects/<project>/<id>.jsonl. */
async function claudeTranscript(id: string, home: string) {
  const projects = join(home, ".claude", "projects");
  let entries: string[];
  try {
    entries = await readdir(projects);
  } catch {
    return undefined;
  }
  for (const project of entries) {
    const path = join(projects, project, `${id}.jsonl`);
    if (
      await stat(path).then(
        (info) => info.isFile(),
        () => false,
      )
    )
      return path;
  }
  return undefined;
}

/** Codex keeps sessions in ~/.codex/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl,
 * newer days first, and the sessions that it archived in
 * ~/.codex/archived_sessions. A thread can adopt a session of any age, so
 * every day is searched; a search reads directory names only. */
async function codexTranscript(id: string, home: string) {
  const root = join(home, ".codex", "sessions");
  const sorted = async (path: string) => {
    try {
      return (await readdir(path)).sort().reverse();
    } catch {
      return [];
    }
  };
  const named = (name: string) => name.startsWith("rollout-") && name.endsWith(`-${id}.jsonl`);
  for (const year of await sorted(root))
    for (const month of await sorted(join(root, year)))
      for (const day of await sorted(join(root, year, month))) {
        const folder = join(root, year, month, day);
        const file = (await sorted(folder)).find(named);
        if (file) return join(folder, file);
      }
  const archived = join(home, ".codex", "archived_sessions");
  const file = (await sorted(archived)).find(named);
  return file ? join(archived, file) : undefined;
}

/** Where Pi keeps its session folders: ~/.pi/agent/sessions, or under
 * PI_CODING_AGENT_DIR when reading the default home. */
export function piSessionsRoot(home = userHome()) {
  const custom = home === userHome() ? process.env.PI_CODING_AGENT_DIR : undefined;
  return join(custom || join(home, ".pi", "agent"), "sessions");
}

/** Pi keeps sessions in ~/.pi/agent/sessions/--<cwd>--/<time>_<id>.jsonl. */
async function piTranscript(id: string, home: string) {
  const root = piSessionsRoot(home);
  let folders: string[];
  try {
    folders = await readdir(root);
  } catch {
    return undefined;
  }
  const suffix = `_${id}.jsonl`;
  for (const folder of folders) {
    const dir = join(root, folder);
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    const file = entries.find((name) => name.endsWith(suffix));
    if (file) return join(dir, file);
  }
  return undefined;
}

/** The transcript file of an agent session, if it is on this computer. */
export function findTranscript(session: Pick<AgentSession, "agent" | "id">, home = userHome()) {
  if (session.agent === "claude") return claudeTranscript(session.id, home);
  if (session.agent === "pi") return piTranscript(session.id, home);
  return codexTranscript(session.id, home);
}

const cut = (value: string, limit: number) =>
  value.length > limit
    ? `${value.slice(0, limit)}\n… ${value.length - limit} more characters`
    : value;

/** Keeps updates small for the browser: no raw tool output, cut text, no
 * huge diffs, and no images from tools, which the thread does not show. Tool
 * screenshots were most of a first view's bytes. */
export function compactUpdate(update: SessionUpdate): SessionUpdate {
  if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")
    return update;
  const { rawOutput: _output, rawInput, ...rest } = update;
  const input = rawInput as Record<string, unknown> | undefined;
  // The thread shows a command; other input stays on this computer.
  const command = typeof input?.command === "string" ? cut(input.command, MAX_TEXT) : undefined;
  const content = update.content?.flatMap((part): ToolCallContent[] => {
    if (part.type === "diff") {
      if ((part.oldText?.length ?? 0) + part.newText.length <= MAX_DIFF) return [part];
      return [
        {
          type: "content",
          content: {
            type: "text",
            text: `${basename(part.path)}: the diff is too large to show here.`,
          },
        },
      ];
    }
    if (part.type !== "content") return [part];
    if (part.content.type === "text")
      return [{ ...part, content: { ...part.content, text: cut(part.content.text, MAX_TEXT) } }];
    return part.content.type === "image" ? [] : [part];
  });
  return {
    ...rest,
    ...(command ? { rawInput: { command } } : {}),
    ...(content ? { content } : {}),
  } as SessionUpdate;
}

/** Reads the complete lines from `offset`, and returns where the next read
 * starts and where the first line starts. */
async function readLines(path: string, offset: number, limit = Number.POSITIVE_INFINITY) {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    if (size < offset)
      return { lines: [] as string[], next: size, first: size, truncated: false, reset: true };
    let start = offset;
    let truncated = false;
    if (size - start > limit) {
      start = size - limit;
      truncated = true;
    }
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    // Offsets count bytes, and a newline byte is never part of another UTF-8
    // character, so lines are found in the bytes and decoded once.
    // A tail starts inside a line; skip to the next one.
    const newline = truncated ? buffer.indexOf(10) : -1;
    const from = truncated ? (newline < 0 ? buffer.length : newline + 1) : 0;
    const end = buffer.lastIndexOf(10);
    const complete = end > from ? buffer.toString("utf8", from, end) : "";
    return {
      lines: complete ? complete.split("\n") : [],
      next: start + Math.max(from, end + 1),
      first: start + from,
      truncated,
      reset: false,
    };
  } finally {
    await handle.close();
  }
}

async function readExactly(handle: FileHandle, buffer: Buffer, position: number) {
  for (let read = 0; read < buffer.length;) {
    const { bytesRead } = await handle.read(buffer, read, buffer.length - read, position + read);
    if (!bytesRead) throw new Error("The transcript changed during the read. Try again.");
    read += bytesRead;
  }
}

/** The complete lines from byte offset `start` up to `end`, where a line
 * starts; `first` is where the first of them starts. When a single line spans
 * past `start`, scans backward to its preceding newline so `first < end` always
 * makes progress. */
export async function readSpan(path: string, start: number, end: number) {
  if (end <= 0) return { lines: [], first: 0 };
  const handle = await open(path, "r");
  try {
    let cursor = Math.max(0, start);
    while (true) {
      const length = end - cursor;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, cursor);
      // A span starts inside a line unless it starts the file. `end` sits right
      // after the preceding line's `\n`, so a newline only at `length - 1`
      // means the entire chunk still lies inside one oversized line.
      const newline = cursor > 0 ? buffer.indexOf(10) : -1;
      if (cursor > 0 && (newline < 0 || newline === length - 1)) {
        cursor = Math.max(0, cursor - PAGE_BYTES);
        continue;
      }
      const from = cursor > 0 ? newline + 1 : 0;
      const text = buffer.toString("utf8", from);
      return { lines: text.split("\n").filter(Boolean), first: cursor + from };
    }
  } finally {
    await handle.close();
  }
}

/**
 * When a session last showed something new: the time of the newest update
 * that its thread shows. A title is not new work, and the bookkeeping lines
 * that the Claude app writes when it opens a session again, after the
 * computer restarts, show nothing. Undefined when no update has a time.
 */
export function shownAt(events: readonly SessionEvent[]): number | undefined {
  let newest: number | undefined;
  for (const { at, update } of events)
    if (at > 0 && update.sessionUpdate !== "session_info_update" && at > (newest ?? 0)) newest = at;
  return newest;
}

/** The tail that tells whether a turn is open, and what the turn does. */
const STATUS_TAIL_BYTES = 256 * 1024;

function createTranscriptReader(agent: AgentSession["agent"]) {
  if (agent === "codex") return createCodexRolloutReader();
  if (agent === "pi") return createPiTranscriptReader();
  return createClaudeTranscriptReader();
}

async function readStatusTail(session: Pick<AgentSession, "agent" | "id">, path: string) {
  const { lines } = await readLines(path, 0, STATUS_TAIL_BYTES);
  const reader = createTranscriptReader(session.agent);
  const events = lines.flatMap((line) => reader.line(line));
  return { events, idle: reader.idle() };
}

/** Whether the session's last turn has ended, and what it does or said, from
 * one read of its transcript's tail. */
export async function transcriptTurn(session: Pick<AgentSession, "agent" | "id">, path: string) {
  const { events, idle } = await readStatusTail(session, path);
  const changedAt = shownAt(events);
  return { idle, turn: summarizeTurn(events, idle), ...(changedAt && { changedAt }) };
}

/** The head of a transcript that holds its first prompt. */
const HEAD_BYTES = 64 * 1024;

/** The first prompt of a session, from its transcript's head: the first line
 * of the first message that the user typed. History searches it. */
export async function transcriptPrompt(session: Pick<AgentSession, "agent" | "id">, path: string) {
  const handle = await open(path, "r");
  let text: string;
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    const end = buffer.subarray(0, bytesRead).lastIndexOf(10);
    text = buffer.toString("utf8", 0, end < 0 ? 0 : end);
  } finally {
    await handle.close();
  }
  const reader = createTranscriptReader(session.agent);
  for (const line of text.split("\n"))
    for (const { update } of reader.line(line)) {
      if (update.sessionUpdate !== "user_message_chunk" || update.content.type !== "text") continue;
      const prompt = update.content.text.trim();
      // Commands and reminders that agents write as user lines are not prompts.
      if (prompt && !prompt.startsWith("<")) return prompt.split("\n")[0]!.slice(0, 400);
    }
  return undefined;
}

/** How far a search for a reply's model and effort reads before the point. */
const CHOICE_BYTES = 16 * 1024 * 1024;

/** A point in a Claude Code session: the model and effort of its last reply
 * up to there, and the byte offset where the point's line ends. */
export interface TranscriptPoint {
  end: number;
  /** The model, as Claude Code names it, such as `claude-opus-5-5`. */
  model?: string;
  effort?: string;
}

/**
 * Reads a Claude Code transcript from its end, to the line of message `at`
 * (or the end, without `at`), and on to the last reply there: a session that
 * Med resumes or forks goes on with that reply's model and effort, so it reads
 * the prompt cache that the session wrote. Undefined when no line is `at`.
 */
export async function transcriptPoint(
  path: string,
  at?: string,
): Promise<TranscriptPoint | undefined> {
  const handle = await open(path, "r");
  try {
    const size = (await handle.stat()).size;
    let end = at === undefined ? size : undefined;
    let model: string | undefined;
    let effort: string | undefined;
    let position = size;
    let read = 0;
    // The start of a line that began in an earlier block, without its newline.
    let carry = Buffer.alloc(0);
    while (position > 0 && !(model && effort) && (end === undefined || read < CHOICE_BYTES)) {
      const length = Math.min(PAGE_BYTES, position);
      position -= length;
      const block = Buffer.alloc(length);
      await handle.read(block, 0, length, position);
      const chunk = carry.length ? Buffer.concat([block, carry]) : block;
      const newline = chunk.indexOf(10);
      if (position > 0 && newline < 0) {
        carry = chunk;
        continue;
      }
      const skip = position > 0 ? newline + 1 : 0;
      carry = chunk.subarray(0, Math.max(0, skip - 1));
      const lines = chunk.toString("utf8", skip).split("\n");
      // Where each line starts; it ends after its newline.
      let offset = position + skip;
      const starts = lines.map((line) => {
        const start = offset;
        offset += Buffer.byteLength(line) + 1;
        return start;
      });
      for (let index = lines.length - 1; index >= 0; index--) {
        const line = lines[index]!;
        const bytes = Buffer.byteLength(line);
        const after = Math.min(size, starts[index]! + bytes + 1);
        if (end !== undefined) read += bytes + 1;
        if (!line) continue;
        if (end === undefined) {
          if (!line.includes(at!)) continue;
          if (parseLine(line)?.uuid !== at) continue;
          end = after;
        }
        if (!line.includes('"assistant"')) continue;
        const entry = parseLine(line);
        if (!entry || entry.type !== "assistant" || entry.isSidechain) continue;
        // Claude Code's own name for the model, with its context window, such
        // as `claude-opus-5-5[1m]`; the API's (message.model) has no window.
        const id = entry.requestedModel;
        if (typeof id === "string" && id && id !== "<synthetic>") model ??= id;
        if (typeof entry.effort === "string" && entry.effort) effort ??= entry.effort;
        if (model && effort) break;
      }
    }
    if (end === undefined) return undefined;
    return { end, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  } finally {
    await handle.close();
  }
}

const parseLine = (line: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

/** The updates in the transcript's tail, without its subagents. */
export async function readTranscriptTail(
  session: Pick<AgentSession, "agent" | "id">,
  path: string,
) {
  return (await readStatusTail(session, path)).events;
}

/** The lines of text that a thread shows for these updates: each prompt and
 * each turn's last reply, since the work between them folds into one row. */
function shownLines(events: SessionEvent[]) {
  const lines = (text: string) =>
    text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 80)), 0);
  let total = 0;
  let reply = "";
  let replying = false;
  for (const { update } of events) {
    const kind = update.sessionUpdate;
    if (kind === "user_message_chunk" || kind === "agent_message_chunk") {
      const text = update.content.type === "text" ? update.content.text : "";
      if (kind === "agent_message_chunk") {
        reply = replying ? reply + text : text;
        replying = true;
        continue;
      }
      // A prompt ends the turn before it; that turn's work is one row.
      total += lines(reply) + Math.min(lines(text), PROMPT_LINES) + 2;
      reply = "";
    }
    if (kind !== "agent_thought_chunk") replying = false;
  }
  return total + lines(reply);
}

export interface TranscriptFeed {
  /** The first view: the updates in the transcript's tail. */
  events: SessionEvent[];
  /** Earlier lines that the first view leaves out. */
  truncated: boolean;
  /** The byte offset of the first view's first line; earlier pages end there. */
  start: number;
  idle: boolean;
  modifiedAt: number;
  /** The byte offset where the next read of the transcript starts. */
  end: number;
}

/**
 * Reads a session's transcript and follows it. `onFeed` gets the first view
 * once, then `onEvents` gets new updates as the agent writes them, including
 * updates from the transcripts of subagents the session starts.
 */
export async function followTranscript(
  session: Pick<AgentSession, "agent" | "id">,
  path: string,
  handlers: {
    onFeed(feed: TranscriptFeed): void;
    onEvents(
      events: SessionEvent[],
      state: { idle: boolean; modifiedAt: number; end: number },
    ): void;
    /** While nobody reads the updates, a promise that resolves when someone
     * does. The follower stops reading until then, and then reads at once. */
    unread?(): Promise<void> | undefined;
  },
  signal: AbortSignal,
) {
  type Source = {
    path: string;
    offset: number;
    mtimeMs: number;
    size: number;
    line(raw: string): SessionEvent[];
    idle?: () => boolean;
    /** A Codex subagent's rollout, which Med finds by its thread ID. */
    find?: () => Promise<string | undefined>;
  };
  const sources: Source[] = [];
  const pending: Source[] = [];
  const subagents = join(dirname(path), session.id, "subagents");
  /** Codex subagents' thread IDs, each read once. */
  const children = new Set<string>();
  const addSource = (file: string, parentToolCallId?: string): Source => {
    if (session.agent === "codex") {
      const reader = createCodexRolloutReader({
        ...(parentToolCallId ? { parentToolCallId } : {}),
        onSubagent: (threadId, toolCallId) => {
          if (children.has(threadId)) return;
          children.add(threadId);
          const child = addSource("", toolCallId);
          child.find = () => findTranscript({ agent: "codex", id: threadId });
          pending.push(child);
        },
      });
      return {
        path: file,
        offset: 0,
        mtimeMs: -1,
        size: -1,
        line: reader.line,
        ...(parentToolCallId ? {} : { idle: reader.idle }),
      };
    }
    if (session.agent === "pi") {
      const reader = createPiTranscriptReader();
      return {
        path: file,
        offset: 0,
        mtimeMs: -1,
        size: -1,
        line: reader.line,
        ...(parentToolCallId ? {} : { idle: reader.idle }),
      };
    }
    const reader = createClaudeTranscriptReader({
      ...(parentToolCallId ? { parentToolCallId } : {}),
      onSubagent: (agentId, toolCallId) => {
        const sub = join(subagents, `agent-${agentId}.jsonl`);
        if (
          !sources.some((source) => source.path === sub) &&
          !pending.some((source) => source.path === sub)
        )
          pending.push(addSource(sub, toolCallId));
      },
    });
    return {
      path: file,
      offset: 0,
      mtimeMs: -1,
      size: -1,
      line: reader.line,
      ...(parentToolCallId ? {} : { idle: reader.idle }),
    };
  };
  const main = addSource(path);
  sources.push(main);

  const read = async (source: Source, limit?: number) => {
    if (source.find) {
      // A child's rollout can come a moment after its spawn: look again later.
      const found = await source.find().catch(() => undefined);
      if (!found) return { events: [] as SessionEvent[], truncated: false, first: 0 };
      source.path = found;
      delete source.find;
    }
    // Check stat before opening: avoids open/read/close on unchanged files every poll.
    const info = await stat(source.path).catch(() => undefined);
    if (!info) return { events: [] as SessionEvent[], truncated: false, first: 0 };
    if (limit === undefined && info.mtimeMs === source.mtimeMs && info.size === source.size)
      return { events: [] as SessionEvent[], truncated: false, first: source.offset };
    const result = await readLines(source.path, source.offset, limit).catch(() => undefined);
    if (!result) return { events: [] as SessionEvent[], truncated: false, first: 0 };
    source.offset = result.next;
    source.mtimeMs = info.mtimeMs;
    source.size = info.size;
    // A tail can start after a call. Its later updates still go to the
    // browser, which keeps them until an earlier page brings the call.
    const events = result.lines.flatMap((line) => source.line(line));
    return { events, truncated: result.truncated, first: result.first };
  };
  const drain = async () => {
    const events: SessionEvent[] = [];
    while (pending.length) {
      const source = pending.shift()!;
      sources.push(source);
      events.push(...(await read(source)).events);
    }
    return events;
  };
  const modified = async () => (await stat(path).catch(() => undefined))?.mtimeMs ?? 0;

  // The first view is the end that fills a few screens, not all of
  // TAIL_BYTES, so a thread shows at once; earlier work loads as the reader
  // scrolls up. Earlier spans read newest first, each once, as earlier pages do.
  const newest = await read(main, FIRST_BYTES);
  let tail = newest.events;
  let start = newest.first;
  for (let reach = FIRST_BYTES; start > 0 && reach < TAIL_BYTES;) {
    if (shownLines(tail) >= FIRST_LINES) break;
    reach = Math.min(reach * 4, TAIL_BYTES);
    const from = Math.max(0, main.offset - reach);
    if (from >= start) continue;
    const span = await readSpan(path, from, start).catch(() => undefined);
    if (!span) break;
    const older = addSource(path);
    tail = [...span.lines.flatMap((line) => older.line(line)), ...tail];
    start = span.first;
  }
  const events = [...tail, ...(await drain())].sort((a, b) => a.at - b.at);
  handlers.onFeed({
    events: events.map((event) => ({ ...event, update: compactUpdate(event.update) })),
    truncated: start > 0,
    start,
    idle: main.idle?.() ?? true,
    modifiedAt: await modified(),
    end: main.offset,
  });

  let lastModified = 0;
  const aborted = new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
  while (!signal.aborted) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    // Nobody reads the updates: wait for a reader, then read at once.
    const waiting = handlers.unread?.();
    if (waiting) await Promise.race([waiting, aborted]);
    if (signal.aborted) break;
    const next: SessionEvent[] = [];
    for (const source of [...sources]) next.push(...(await read(source)).events);
    next.push(...(await drain()));
    const modifiedAt = await modified();
    if (next.length || modifiedAt !== lastModified)
      handlers.onEvents(
        next
          .sort((a, b) => a.at - b.at)
          .map((event) => ({ ...event, update: compactUpdate(event.update) })),
        { idle: main.idle?.() ?? true, modifiedAt, end: main.offset },
      );
    lastModified = modifiedAt;
  }
}

/** A follower stays this long after its last stream closes. Without a
 * stream it does not read; a stream that comes back gets only what is new. */
const FEED_LINGER_MS = 10 * 60_000;
/** At most this many followers stay without a stream: one for each tab that
 * stays loaded. */
const IDLE_FEEDS = 16;

type FeedHandlers = {
  /** `feed` names the follower; `resumed` marks the updates after what a
   * stream already has, rather than a first view. */
  onFeed(feed: Omit<TranscriptFeed, "end"> & { feed: string; resumed?: true }): void;
  onEvents(events: SessionEvent[], state: { idle: boolean; modifiedAt: number }): void;
};

/**
 * One follower per transcript, which the streams that show it share. A
 * stream gets the first view and the updates since at once, without a read,
 * while the transcript is followed: as when a click follows a read ahead, or
 * a thread shows again. A follower stays a while after its last stream
 * closes. One that has read more than a first view since starts anew for the
 * next stream, so that a first view stays near TAIL_BYTES.
 */
export function createTranscriptFeeds(linger = FEED_LINGER_MS) {
  interface Feed {
    id: string;
    view: Promise<TranscriptFeed>;
    /** Resolves when the follower stops, and rejects if it fails. */
    done: Promise<void>;
    listeners: Set<FeedHandlers["onEvents"]>;
    /** Adds a listener, and wakes a follower that waits for one. */
    listen(listener: FeedHandlers["onEvents"]): void;
    users: number;
    stop: AbortController;
    timer?: ReturnType<typeof setTimeout>;
    grown: boolean;
  }
  const feeds = new Map<string, Feed>();
  const stopFeed = (path: string, feed: Feed) => {
    clearTimeout(feed.timer);
    feed.stop.abort();
    if (feeds.get(path) === feed) feeds.delete(path);
  };
  const start = (session: Pick<AgentSession, "agent" | "id">, path: string) => {
    let current: TranscriptFeed | undefined;
    let firstEnd = 0;
    let shown!: (view: TranscriptFeed) => void;
    const view = new Promise<TranscriptFeed>((resolve) => (shown = resolve));
    const stop = new AbortController();
    const listeners = new Set<FeedHandlers["onEvents"]>();
    // Resolves when a stream listens again.
    let heard: { promise: Promise<void>; resolve: () => void } | undefined;
    const listen = (listener: FeedHandlers["onEvents"]) => {
      listeners.add(listener);
      heard?.resolve();
      heard = undefined;
    };
    const done = followTranscript(
      session,
      path,
      {
        onFeed(first) {
          current = first;
          firstEnd = first.end;
          shown(first);
        },
        onEvents(events, { end, ...state }) {
          current!.events.push(...events);
          Object.assign(current!, state);
          if (end - firstEnd > TAIL_BYTES && feeds.get(path) === feed) {
            feed.grown = true;
            feeds.delete(path);
          }
          for (const listener of listeners) listener(events, state);
        },
        unread() {
          if (listeners.size) return undefined;
          if (!heard) {
            let resolve!: () => void;
            const promise = new Promise<void>((done) => (resolve = done));
            heard = { promise, resolve };
          }
          return heard.promise;
        },
      },
      stop.signal,
    );
    const feed: Feed = {
      id: crypto.randomUUID(),
      // A follower that fails before its first view fails its streams.
      view: Promise.race([view, done.then(() => view)]),
      done,
      listeners,
      listen,
      users: 0,
      stop,
      grown: false,
    };
    done.catch(() => stopFeed(path, feed));
    return feed;
  };
  return {
    /**
     * Follows a transcript until `signal` aborts, as `followTranscript` does.
     * A stream that `has` the first `count` updates of this follower, as a
     * thread kept in the browser does, gets only the later ones.
     */
    async follow(
      session: Pick<AgentSession, "agent" | "id">,
      path: string,
      handlers: FeedHandlers,
      signal: AbortSignal,
      has?: { feed: string; count: number },
    ) {
      if (signal.aborted) return;
      let feed = feeds.get(path);
      clearTimeout(feed?.timer);
      // The most recent comes last, so the oldest idle follower stops first.
      feeds.delete(path);
      feed ??= start(session, path);
      feeds.set(path, feed);
      feed.users++;
      try {
        const view = await feed.view;
        if (signal.aborted) return;
        const { end: _end, ...state } = view;
        const resumed = has?.feed === feed.id && has.count <= view.events.length;
        handlers.onFeed({
          ...state,
          events: view.events.slice(resumed ? has.count : 0),
          feed: feed.id,
          ...(resumed ? { resumed: true as const } : {}),
        });
        feed.listen(handlers.onEvents);
        try {
          await Promise.race([
            new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            ),
            feed.done,
          ]);
        } finally {
          feed.listeners.delete(handlers.onEvents);
        }
      } finally {
        if (!--feed.users) {
          if (feed.grown || feeds.get(path) !== feed) stopFeed(path, feed);
          else {
            const stopping = feed;
            feed.timer = setTimeout(() => stopFeed(path, stopping), linger);
            const idle = [...feeds].filter(([, entry]) => !entry.users);
            for (const [key, entry] of idle.slice(0, -IDLE_FEEDS)) stopFeed(key, entry);
          }
        }
      }
    },
    close() {
      for (const [path, feed] of [...feeds]) stopFeed(path, feed);
    },
  };
}

/** An earlier page reads at most this much before its end. */
const PAGE_BYTES = 4 * 1024 * 1024;

/** A text-only read needs the parent transcript. The browser's richer page
 * below also follows every child and includes tool results and images. */
export async function readParentPage(
  agent: AgentSession["agent"],
  handle: FileHandle,
  before: number,
  bytes: number,
  keep: (event: SessionEvent) => SessionEvent | undefined,
) {
  const start = Math.max(0, before - bytes);
  const reader = createTranscriptReader(agent);
  const events: SessionEvent[] = [];
  // Replay forwards with a single reader. Claude, for example, reconciles
  // queued prompts with their echo across arbitrarily large tool results.
  // Only the pending line crosses a buffer boundary, in bytes so a UTF-8
  // codepoint split between reads survives intact.
  let partial = start > 0;
  let pending: Buffer[] = [];
  for (let offset = start; offset < before;) {
    const chunk = Buffer.alloc(Math.min(before - offset, PAGE_BYTES));
    await readExactly(handle, chunk, offset);
    offset += chunk.length;
    let from = 0;
    if (partial) {
      from = chunk.indexOf(10) + 1;
      if (!from) continue;
      partial = false;
    }
    const end = offset === before ? chunk.length : chunk.lastIndexOf(10) + 1;
    if (!end) {
      pending.push(chunk);
      continue;
    }
    const body = chunk.subarray(from, end);
    const complete = pending.length ? Buffer.concat([...pending, body]) : body;
    pending = end < chunk.length ? [chunk.subarray(end)] : [];
    for (const line of complete.toString("utf8").split("\n")) {
      if (!line) continue;
      for (const event of reader.line(line)) {
        const selected = keep(event);
        if (selected) events.push(selected);
      }
    }
  }
  return { events: events.sort((a, b) => a.at - b.at), start };
}

/**
 * The updates of the lines before byte offset `before`: a page that ends
 * where the first view or the page after it starts. Subagents that the page
 * starts come with it. `start` is where the next earlier page ends.
 */
export async function readTranscriptPage(
  session: Pick<AgentSession, "agent" | "id">,
  path: string,
  before: number,
) {
  const end = Math.min(Math.max(0, before), (await stat(path)).size);
  const { lines, first: start } = await readSpan(path, end - PAGE_BYTES, end);
  const events: SessionEvent[] = [];
  if (session.agent === "codex") {
    // The spawn's output and its activity event both name the child.
    const children = new Map<string, string>();
    const reader = createCodexRolloutReader({
      onSubagent: (threadId, toolCallId) => {
        if (!children.has(threadId)) children.set(threadId, toolCallId);
      },
    });
    for (const line of lines) events.push(...reader.line(line));
    const childEvents = await Promise.all(
      [...children].map(async ([threadId, toolCallId]) => {
        const child = await findTranscript({ agent: "codex", id: threadId });
        const read = child && (await readLines(child, 0, TAIL_BYTES).catch(() => undefined));
        if (!read) return [] as SessionEvent[];
        const childReader = createCodexRolloutReader({ parentToolCallId: toolCallId });
        return read.lines.flatMap((line) => childReader.line(line));
      }),
    );
    for (const list of childEvents) events.push(...list);
  } else if (session.agent === "pi") {
    const reader = createPiTranscriptReader();
    for (const line of lines) events.push(...reader.line(line));
  } else {
    const subagents: [string, string][] = [];
    const reader = createClaudeTranscriptReader({
      onSubagent: (agentId, toolCallId) => subagents.push([agentId, toolCallId]),
    });
    for (const line of lines) events.push(...reader.line(line));
    const subEvents = await Promise.all(
      subagents.map(async ([agentId, toolCallId]) => {
        const sub = join(dirname(path), session.id, "subagents", `agent-${agentId}.jsonl`);
        const read = await readLines(sub, 0, TAIL_BYTES).catch(() => undefined);
        if (!read) return [] as SessionEvent[];
        const subReader = createClaudeTranscriptReader({ parentToolCallId: toolCallId });
        return read.lines.flatMap((line) => subReader.line(line));
      }),
    );
    for (const list of subEvents) events.push(...list);
  }
  return {
    events: events
      .sort((a, b) => a.at - b.at)
      .map((event) => ({ ...event, update: compactUpdate(event.update) })),
    start,
  };
}

// Pi started in Med has two identities. Its ACP log contains the text,
// while its native transcript is the only authority for editable entry IDs.
// Match a contiguous suffix, never a fuzzy text search or a rendered row ID.
export function withPiPrompts(log: SessionEvent[], native: SessionEvent[]) {
  const prompts = (events: SessionEvent[]) =>
    events.flatMap(({ update }, index) =>
      update.sessionUpdate === "user_message_chunk" ? [{ index, update }] : [],
    );
  const a = prompts(log),
    b = prompts(native);
  // A pending or failed send may repeat an earlier prompt verbatim.
  // Without a matching prompt count the suffix is ambiguous.
  if (a.length !== b.length) return log;
  const out = log.slice();
  for (let n = 1; n <= Math.min(a.length, b.length); n++) {
    const current = a.at(-n)!,
      saved = b.at(-n)!.update;
    if (
      saved.content.type !== "text" ||
      current.update.content.type !== "text" ||
      saved.content.text !== current.update.content.text
    )
      break;
    if (!saved.messageId?.startsWith("pi-prompt:")) continue;
    out[current.index] = {
      ...log[current.index]!,
      update: { ...current.update, messageId: saved.messageId },
    };
  }
  return out;
}

/** A prompt in a transcript, for the turn index. */
export interface TranscriptTurn {
  /** The byte offset of the prompt's line. */
  offset: number;
  at: number;
  text: string;
}
const MAX_TURN_INDEXES = 32;
interface TurnIndex {
  dev: number;
  ino: number;
  size: number;
  modifiedAt: number;
  changedAt: number;
  scanned: number;
  edge: Buffer;
  turns: TranscriptTurn[];
}
const turnIndexes = new Map<string, TurnIndex>();

// Providers normally append. An editor may rewrite a longer file in
// place, keeping its inode. Check the header and the previous end before
// reusing offsets. Keep these bytes independent of the 4 MiB scan buffer.
async function indexEdge(handle: FileHandle, size: number) {
  const length = Math.min(size, 512);
  const bytes = Buffer.alloc(length);
  const first = length < size ? 256 : length;
  if (first) await readExactly(handle, bytes.subarray(0, first), 0);
  if (first < length) await readExactly(handle, bytes.subarray(first), size - 256);
  return bytes;
}

// All three readers accept a message with role "user". In Codex this is a
// response_item, not the event_msg echo named "user_message". Keep the byte
// filter permissive. The provider's own reader decides what is a prompt.
const promptLine = (agent: AgentSession["agent"], line: string) =>
  line.includes('"user"') &&
  (agent === "claude" ? !line.includes('"tool_result"') : line.includes('"message"'));

/**
 * Each prompt in a transcript, with its byte offset. One scan reads the file
 * in pages; the index is kept and extended as the transcript grows.
 */
export async function transcriptTurns(
  session: Pick<AgentSession, "agent" | "id">,
  path: string,
): Promise<TranscriptTurn[]> {
  const known = turnIndexes.get(path);
  const current = known && (await stat(path));
  if (
    current &&
    known.dev === current.dev &&
    known.ino === current.ino &&
    known.size === current.size &&
    known.modifiedAt === current.mtimeMs &&
    known.changedAt === current.ctimeMs
  ) {
    // Refresh LRU order.
    turnIndexes.delete(path);
    turnIndexes.set(path, known);
    return known.turns;
  }
  // Never append to the published array. Two windows may ask for the new
  // turns concurrently, or a session file may be replaced at the same path.
  const handle = await open(path, "r");
  try {
    const info = await handle.stat();
    const previous =
      known &&
      known.dev === info.dev &&
      known.ino === info.ino &&
      info.size > known.size &&
      known.edge.equals(await indexEdge(handle, known.size))
        ? known
        : undefined;
    const turns = previous ? previous.turns.slice() : [];
    const reader = createTranscriptReader(session.agent);
    const edge = await indexEdge(handle, info.size);
    let offset = previous?.scanned ?? 0;
    while (offset < info.size) {
      const length = Math.min(PAGE_BYTES, info.size - offset);
      // A short file read is not evidence of a line larger than a page.
      const buffer = Buffer.alloc(length);
      await readExactly(handle, buffer, offset);
      const end = buffer.lastIndexOf(10);
      // One line longer than a page: skip it whole.
      if (end < 0) {
        if (offset + length >= info.size) break;
        const next = await nextLine(handle, offset + length, info.size);
        if (next === undefined) break;
        offset = next;
        continue;
      }
      let lineStart = 0;
      while (lineStart <= end) {
        const lineEnd = buffer.indexOf(10, lineStart);
        const line = buffer.toString("utf8", lineStart, lineEnd);
        if (promptLine(session.agent, line)) {
          for (const event of reader.line(line)) {
            const update = event.update;
            if (update.sessionUpdate !== "user_message_chunk" || update.content.type !== "text")
              continue;
            const text = update.content.text.trim().split("\n")[0]!.slice(0, 160);
            // Commands and reminders that Claude Code writes as user lines are not prompts.
            if (text && (!text.startsWith("<") || text.startsWith("<quote>")))
              turns.push({ offset: offset + lineStart, at: event.at, text });
            break;
          }
        }
        lineStart = lineEnd + 1;
      }
      offset += end + 1;
    }
    turnIndexes.delete(path);
    turnIndexes.set(path, {
      dev: info.dev,
      ino: info.ino,
      size: info.size,
      modifiedAt: info.mtimeMs,
      changedAt: info.ctimeMs,
      scanned: offset,
      edge,
      turns,
    });
    while (turnIndexes.size > MAX_TURN_INDEXES)
      turnIndexes.delete(turnIndexes.keys().next().value!);
    return turns;
  } finally {
    await handle.close();
  }
}

/** The offset after the newline at or after `from`. */
async function nextLine(handle: Awaited<ReturnType<typeof open>>, from: number, size: number) {
  const buffer = Buffer.alloc(64 * 1024);
  let offset = from;
  while (offset < size) {
    const { bytesRead } = await handle.read(
      buffer,
      0,
      Math.min(buffer.length, size - offset),
      offset,
    );
    if (!bytesRead) break;
    const newline = buffer.subarray(0, bytesRead).indexOf(10);
    if (newline >= 0) return offset + newline + 1;
    offset += bytesRead;
  }
  return undefined;
}
