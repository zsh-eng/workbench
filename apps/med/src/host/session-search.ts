import { createClaudeDesktopTitles } from "./claude-desktop";
import { realpath, stat } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import {
  desktopAppNames,
  isDesktopAgy,
  type DesktopApp,
  type FoundAgent,
  type SessionEntry,
} from "../shared/found-sessions";
import { parseSessionKey, sessionKey } from "../shared/threads";
import {
  HEAD_BYTES,
  codexDayFolders,
  folderNames as names,
  isRollout,
  piSessionId,
  readEdge,
  readHead,
  rolloutId,
  scanLines,
} from "./session-index";
import { piSessionsRoot } from "./agent-transcripts";
import { userHome } from "./service/discover";

// `med thread find` and `med thread adopt` reach the Claude Code, Codex and Pi
// sessions of any age on this computer. The thread list shows only the recent
// ones in the registered repositories (session-index.ts). A search lists
// every transcript and reads its head once per change of the file; for Claude
// Code it also reads the end, where a title that the user sets later goes.
// Codex's archived sessions are in the search too.

/** Claude Code appends a title that the user sets, and its summaries. */
const TITLE_TAIL_BYTES = 64 * 1024;
/** Transcripts that a search reads at once. */
const READS = 16;
/** Sessions that the search keeps; it forgets all of them past this. */
const MAX_CACHED = 20_000;
/** The shortest start of an ID that names a session. */
const MIN_PREFIX = 6;

/** What a transcript says about its session, for a search. */
export interface SessionInfo {
  application?: DesktopApp;
  agent: FoundAgent | "agy";
  id: string;
  path?: string;
  archived?: true;
  mtimeMs: number;
  createdAt: number;
  cwd?: string;
  /** Claude Code's custom title or agent name, or Codex's thread name. */
  name?: string;
  summary?: string;
  /** The first sentence of the first prompt, as a thread name. */
  prompt?: string;
  /** The first prompt, cut to 2000 characters. */
  text?: string;
  title: string;
  /** A Codex guardian review or subagent: its parent shows it. */
  automatic?: true;
}

export const discoveryKey = (row: SessionInfo) =>
  sessionKey({ agent: row.agent === "agy" ? "acp" : row.agent, id: row.id });

type Listed = { agent: FoundAgent; path: string; id?: string; archived?: true };

const validId = (id: string | undefined): id is string => !!id && /^[A-Za-z0-9_-]{1,128}$/.test(id);

/** Every transcript: Claude Code's projects, and Codex's day folders and archive. */
async function listTranscripts(home: string, desktopOnly = false) {
  const files: Listed[] = [];
  const projects = join(home, ".claude", "projects");
  for (const folder of await names(projects))
    for (const name of await names(join(projects, folder)))
      if (name.endsWith(".jsonl"))
        files.push({
          agent: "claude",
          path: join(projects, folder, name),
          id: basename(name, ".jsonl"),
        });
  for (const folder of await codexDayFolders(join(home, ".codex", "sessions")))
    for (const name of await names(folder))
      if (isRollout(name))
        files.push({ agent: "codex", path: join(folder, name), id: rolloutId(name) });
  const archived = join(home, ".codex", "archived_sessions");
  for (const name of await names(archived))
    if (isRollout(name))
      files.push({
        agent: "codex",
        path: join(archived, name),
        id: rolloutId(name),
        archived: true,
      });
  if (desktopOnly) return files;
  const piRoot = piSessionsRoot(home);
  for (const folder of await names(piRoot))
    for (const name of await names(join(piRoot, folder)))
      if (name.endsWith(".jsonl"))
        files.push({
          agent: "pi",
          path: join(piRoot, folder, name),
          id: piSessionId(name),
        });
  return files;
}

/** The transcript at a path, when it is one in the agents' folders. */
async function transcriptAt(path: string, home: string): Promise<Listed | undefined> {
  const real = await realpath(path).catch(() => undefined);
  if (!real) return undefined;
  const parts = (folder: string) => {
    const inside = relative(folder, real);
    return inside && !inside.split(sep).includes("..") ? inside.split(sep) : [];
  };
  for (const base of new Set([home, await realpath(home).catch(() => home)])) {
    const claude = parts(join(base, ".claude", "projects"));
    if (claude.length === 2 && claude[1]!.endsWith(".jsonl"))
      return { agent: "claude", path: real, id: basename(claude[1]!, ".jsonl") };
    const codex = parts(join(base, ".codex", "sessions"));
    if (codex.length === 4 && isRollout(codex[3]!))
      return { agent: "codex", path: real, id: rolloutId(codex[3]!) };
    const archived = parts(join(base, ".codex", "archived_sessions"));
    if (archived.length === 1 && isRollout(archived[0]!))
      return { agent: "codex", path: real, id: rolloutId(archived[0]!), archived: true };
  }
  const piRoot = piSessionsRoot(home);
  for (const base of new Set([piRoot, await realpath(piRoot).catch(() => piRoot)])) {
    const pi = parts(base);
    if (pi.length === 2 && pi[1]!.endsWith(".jsonl"))
      return { agent: "pi", path: real, id: piSessionId(pi[1]!) };
  }
  return undefined;
}

async function readInfo(file: Listed, mtimeMs: number): Promise<SessionInfo | undefined> {
  const head = await readHead(file.agent, file.path);
  // A Codex rollout has its title in the session index; a long head is not needed.
  const first = scanLines(file.agent, head.lines, { early: file.agent === "codex" });
  const last =
    (file.agent === "claude" || file.agent === "pi") && head.size > HEAD_BYTES
      ? scanLines(file.agent, (await readEdge(file.path, "tail", TITLE_TAIL_BYTES)).lines)
      : undefined;
  const id = file.agent === "claude" ? file.id : (first.id ?? file.id);
  if (!validId(id)) return undefined;
  const cwd = last?.cwd ?? first.cwd;
  const name = last?.name ?? first.name;
  const aiTitle = last?.aiTitle ?? first.aiTitle;
  const summary = last?.summary ?? first.summary;
  return {
    agent: file.agent,
    application:
      first.application ??
      (!first.entrypoint && file.agent === "claude" ? last?.application : undefined),
    id,
    path: file.path,
    ...(file.archived ? { archived: true as const } : {}),
    mtimeMs,
    createdAt: first.createdAt ?? mtimeMs,
    ...(cwd ? { cwd } : {}),
    ...(name ? { name } : {}),
    ...(summary ? { summary } : {}),
    ...(first.prompt ? { prompt: first.prompt } : {}),
    ...(first.text ? { text: first.text } : {}),
    title: name ?? aiTitle ?? summary ?? first.prompt ?? "Agent session",
    ...(first.source && first.source.kind !== "session" ? { automatic: true as const } : {}),
  };
}

/** A session for the API, with the thread that holds it and its repository. */
export function sessionEntry(
  info: SessionInfo,
  extra: { thread?: { id: string; archived?: boolean }; repository?: string } = {},
): SessionEntry {
  return {
    agent: info.agent,
    ...(info.application && { application: info.application }),
    id: info.id,
    title: info.title,
    ...(info.text ? { prompt: info.text.replace(/\s+/g, " ").slice(0, 200) } : {}),
    ...(info.cwd ? { cwd: info.cwd } : {}),
    path: info.path,
    createdAt: new Date(info.createdAt).toISOString(),
    updatedAt: new Date(info.mtimeMs).toISOString(),
    ...(info.archived ? { archived: true } : {}),
    ...(extra.repository ? { repository: extra.repository } : {}),
    ...(extra.thread ? { thread: extra.thread } : {}),
  };
}

/**
 * Finds Claude Code, Codex and Pi sessions of any age: by words, for `med thread
 * find`, and by ID or path, for `med thread adopt`.
 */
export function createSessionSearch(options: {
  /** Codex Desktop's thread names, by session ID. */
  codexNames(): Promise<Map<string, string>>;
  home?: () => string;
  indexed?: (desktopOnly: boolean) => Promise<SessionInfo[]>;
  desktop?: () => Promise<SessionInfo[]>;
}) {
  const home = options.home ?? userHome;
  const desktopTitles = createClaudeDesktopTitles();
  const cache = new Map<string, { mtimeMs: number; size: number; info?: SessionInfo }>();

  /** The sessions of these transcripts, newest first: one per session, from
   * its newest file, and only those with a prompt or a name. */
  const sessions = async (files: readonly Listed[]) => {
    const infos: SessionInfo[] = [];
    const readingTitles = files.some((f) => f.agent === "claude")
      ? desktopTitles(home()).catch(() => new Map<string, string>())
      : new Map<string, string>();
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const file = files[next++]!;
        const info = await stat(file.path).catch(() => undefined);
        if (!info?.isFile()) continue;
        let known = cache.get(file.path);
        if (!known || known.mtimeMs !== info.mtimeMs || known.size !== info.size) {
          const read = await readInfo(file, info.mtimeMs).catch(() => undefined);
          known = { mtimeMs: info.mtimeMs, size: info.size, ...(read ? { info: read } : {}) };
          if (cache.size >= MAX_CACHED) cache.clear();
          cache.set(file.path, known);
        }
        if (known.info) infos.push(known.info);
      }
    };
    await Promise.all(Array.from({ length: READS }, worker));
    const codexNames = files.some((file) => file.agent === "codex")
      ? await options.codexNames().catch(() => new Map<string, string>())
      : new Map<string, string>();
    const claudeTitles = await readingTitles;
    const newest = new Map<string, SessionInfo>();
    for (const info of infos) {
      const name =
        (info.agent === "codex" && codexNames.get(info.id)) ||
        info.name ||
        (info.application === "claude" && claudeTitles.get(info.id));
      // A session without a prompt or a name has done nothing to show.
      if (!info.prompt && !name && !(info.application && info.title !== "Agent session")) continue;
      const session = name ? { ...info, name, title: name } : info;
      const key = `${info.agent}:${info.id}`;
      const known = newest.get(key);
      if (!known || known.mtimeMs < session.mtimeMs) newest.set(key, session);
    }
    return [...newest.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
  };

  // Start both sources once per search burst. The palette can use recent
  // results and the on-disk listing while Desktop is still paging its index.
  function scan(desktopOnly = false) {
    // Desktop's local index should never wait for either CLI to start.
    const files = listTranscripts(home(), desktopOnly).then(sessions);
    const local = options.desktop
      ? Promise.all([files, options.desktop().catch(() => [])]).then(([rows, desktop]) =>
          [...rows, ...desktop].sort((a, b) => b.mtimeMs - a.mtimeMs),
        )
      : files;
    const indexed = options.indexed?.(desktopOnly).catch(() => []) ?? [];
    const full = Promise.all([local, indexed]).then(([files, desktop]) => {
      if (!desktop.length) return files;
      const byId = new Map(files.map((row) => [discoveryKey(row), row]));
      for (const row of desktop) {
        const key = discoveryKey(row);
        const known = byId.get(key);
        if (!known) byId.set(key, row);
        else if (!known.application && row.application)
          byId.set(key, { ...known, application: row.application });
      }
      return [...byId.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
    });
    return {
      local,
      full,
      filesReady: false,
      resolved: undefined as SessionInfo[] | undefined,
    };
  }
  const snapshots = new Map<boolean, ReturnType<typeof scan>>();
  function listing(desktopOnly = false) {
    const snapshot = snapshots.get(desktopOnly);
    if (snapshot) return snapshot;
    const current = scan(desktopOnly);
    snapshots.set(desktopOnly, current);
    const forget = () => {
      if (snapshots.get(desktopOnly) === current) snapshots.delete(desktopOnly);
    };
    void current.local.then(() => {
      current.filesReady = true;
    }, forget);
    void current.full.then((rows) => {
      current.resolved = rows;
      setTimeout(forget, 10_000).unref();
    }, forget);
    return current;
  }

  type Palette = {
    desktopOnly?: boolean;
    project: (cwd: string) => string | undefined;
    exclude?: string;
  };
  function match(rows: readonly SessionInfo[], text: string, limit: number, palette?: Palette) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const matches: SessionInfo[] = [];
    for (const session of rows) {
      // Guardian reviews and subagents show in their parents.
      if (session.automatic || palette?.exclude === discoveryKey(session)) continue;
      if (palette?.desktopOnly && !session.application) continue;
      if (words.length) {
        const haystack = [
          session.application && desktopAppNames[session.application] + " Desktop",
          session.agent === "claude"
            ? "Claude Code"
            : session.agent === "agy"
              ? "Antigravity agy"
              : session.agent,
          session.title,
          session.summary,
          session.text,
          session.cwd,
          session.id,
          session.cwd && palette?.project(session.cwd),
        ]
          .filter(Boolean)
          .join("\n")
          .toLowerCase();
        if (!words.every((word) => haystack.includes(word))) continue;
      }
      matches.push(session);
      if (matches.length === limit) break;
    }
    return matches;
  }

  return {
    async find(text: string, limit = 20, palette?: Palette) {
      return match(
        await (palette ? listing(palette.desktopOnly) : scan()).full,
        text,
        limit,
        palette,
      );
    },
    async progress(
      text: string,
      limit: number,
      palette: Palette,
      stage: "recent" | "local",
      recent: () => SessionInfo[],
    ) {
      const current = listing(palette.desktopOnly);
      if (!current.filesReady && stage === "recent") {
        const sessions = match(recent(), text, limit, palette);
        if (sessions.length) return { sessions, more: "local" as const };
      }
      const local = await current.local;
      if (!current.resolved) {
        const sessions = match(local, text, limit, palette);
        if (sessions.length) return { sessions, more: "full" as const };
      }
      return { sessions: match(await current.full, text, limit, palette) };
    },
    /**
     * The sessions that `input` names: the path of a transcript in the
     * agents' folders; `claude:<id>` or `codex:<id>`; a found thread's ID;
     * a session ID; or the start of one, of 6 characters or more. A full ID
     * wins over IDs that only start with it.
     */
    async lookup(input: string): Promise<SessionInfo[]> {
      const value = input.trim();
      if (value.includes("/") || value.endsWith(".jsonl")) {
        const file = await transcriptAt(value, home());
        return file ? sessions([file]) : [];
      }
      if (value.startsWith("agy:")) {
        const prefix = value.slice(4);
        if (!validId(prefix) || prefix.length < MIN_PREFIX) return [];
        const listingForAgent = listing(isDesktopAgy(prefix));
        const matches = (
          await (isDesktopAgy(prefix) && options.desktop
            ? listingForAgent.local
            : listingForAgent.full)
        ).filter((row) => row.agent === "agy" && row.id.startsWith(prefix));
        const exact = matches.find((row) => row.id === prefix);
        return exact ? [exact] : matches;
      }
      let agent: FoundAgent | undefined;
      let id = value;
      const found = parseSessionKey(value);
      const named = /^(claude|codex|pi):(.+)$/.exec(value);
      if (found && found.agent !== "acp") ({ agent, id } = { agent: found.agent, id: found.id });
      else if (named) [agent, id] = [named[1] as FoundAgent, named[2]!];
      if (!validId(id) || id.length < MIN_PREFIX) return [];
      const listed = (await listTranscripts(home())).filter(
        (file) => (!agent || file.agent === agent) && file.id?.startsWith(id),
      );
      const exact = listed.filter((file) => file.id === id);
      const local = await sessions(exact.length ? exact : listed);
      if (!options.indexed || (agent && agent !== "codex") || local.some((row) => row.id === id))
        return local;
      if (agent === "codex") {
        for (const cached of snapshots.values()) {
          const match = cached.resolved?.find(
            (row) => row.agent === "codex" && !row.path && row.id === id,
          );
          if (match) return [match];
        }
      }
      // A Codex result can exist only in the Desktop index. Reuse that
      // lookup without starting Antigravity's CLI to open a Codex thread.
      const current =
        agent === "codex"
          ? (snapshots.get(true) ?? snapshots.get(false) ?? listing(true))
          : listing();
      const indexed = (await current.full).filter(
        (row) => !row.path && (!agent || row.agent === agent) && row.id.startsWith(id),
      );
      const full = indexed.find((row) => row.id === id);
      return full ? [full] : [...local, ...indexed];
    },
    /** The sessions with these IDs, from one listing. */
    async exactly(wanted: readonly { agent: FoundAgent; id: string }[]): Promise<SessionInfo[]> {
      if (!wanted.length) return [];
      const keys = new Set(wanted.map(({ agent, id }) => `${agent}:${id}`));
      return sessions(
        (await listTranscripts(home())).filter((file) => keys.has(`${file.agent}:${file.id}`)),
      );
    },
  };
}
