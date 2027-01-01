import { reviewAddress } from "../shared/review-link";
import { createAssetReader, type EmbeddedAssets } from "./static-assets";
import { serveMedia, mediaHeaders } from "./media";
import { imagesText, pruneImages, saveImages } from "./prompt-images";
import { mediaType } from "../shared/media";
import { fileChangesRequestSchema } from "../shared/file-changes";
import { fileChanges } from "./repository/file-changes";
import { markdownAsset } from "./markdown-assets";
import { browseSourceSchema, type BrowseRead } from "../shared/browse";
import { LocalFiles } from "./local-files";
import { ChannelResponse, channelRequest, LIVE_PATH, liveInputSchema } from "./live-streams";
import { PullJobs } from "./pull-workspace";
import { isPullReviewKey, parsePullUrl, pullStartSchema } from "../shared/pull-workspace";
import { localPathSchema } from "../shared/local-file";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, extname, resolve, relative, isAbsolute, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { loadPatchParser, type FileDiffMetadata } from "./repository/patch-parser";
import { normalizeDiffMetadataPaths } from "../shared/hunk/diffPaths";
import {
  apiErrorMessage,
  comparisonKey,
  MAX_COMPARISON_PATHS,
  notesRequestSchema,
  noteMutationSchema,
  reviewRequestSchema,
  type ApiError,
  type ChangeEvent,
  type Comparison,
  type NoteState,
  type Repository,
  type ReviewRequest,
  type ReviewResponse,
  type Session,
} from "../shared/protocol";
import { gitTargets, pushBranch } from "./repository/git-actions";
import {
  commitStaged,
  discardChanges,
  pushCurrentBranch,
  stageHunk,
  stagePaths,
  workingFileChanges,
  workingStatus,
} from "./repository/commit-flow";
import { commitRoutes, pushRequestSchema } from "../shared/git-actions";
import { route, routeTable } from "./routes";
import { createDependencyInfo } from "./dependency-info";
import { declareGenerated } from "./repository/generated";
import { generatedRoutes } from "../shared/generated";
import {
  endpointNames,
  loadCommitDetails,
  loadHistory,
  loadRangeCommits,
  resolveRepository,
} from "./repository/history";
import {
  changePendingReview,
  loadPullRequestComments,
  type PendingReviewChange,
} from "./repository/pull-request";
import {
  loadDescriptionImage,
  loadLivePullRequest,
  readCheckLog,
} from "./repository/pull-request-live";
import { ReviewService } from "./repository/review";
import { HostError } from "./runtime/errors";
import { ProcessFailure } from "./runtime/process";
import { watchRepository, type WatchOptions } from "./runtime/watch";
import { createCodeCheck, webEntry } from "./runtime/build";
import { NoteService } from "./notes";
import {
  browseListRequestSchema,
  browseReadRequestSchema,
  browseWriteRequestSchema,
} from "../shared/browse";
import { listBrowse, readBrowse, writeBrowse } from "./repository/browse";
import { browseBlameRequestSchema, browseSearchRequestSchema } from "../shared/inspect";
import { blameBrowse } from "./repository/inspect";
import {
  symbolHoverRequestSchema,
  symbolSearchRequestSchema,
  type SymbolHover,
  type SymbolHoverRequest,
  type SymbolSearch,
} from "../shared/symbols";
import { definitionText } from "../shared/definition-text";
import { PullInboxReader } from "./pull-inbox";
import { FileSymbolService, WorkingTreeSymbols } from "./search/symbols";
import { type SearchOptions } from "./search/service";
import { BasePulls } from "./repository/base-pull";
import { RepositoryRegistry } from "./repository/registry";
import { Memo } from "./repository/cache";
import { CheckoutRevisions } from "./repository/events";
import { removeWorktree } from "./repository/worktrees";
import { runProcess } from "./runtime/process";
import {
  prepareSuperagentFolder,
  SUPERAGENT_CHOICES,
  SUPERAGENT_KEY,
  SUPERAGENT_TITLE,
  superagentBrief,
  superagentFolder,
} from "./superagent";
import { acceptWebSocket } from "./runtime/websocket";
import { CodexReviews } from "./codex-reviews";
import {
  MAX_REVIEW_FILE,
  ReviewFiles,
  reviewFileIsCurrent,
  reviewFileTarget,
  reviewFileText,
  reviewVersion,
} from "./review-files";
import { replyHelp, SavedReviewStore, type CommitLens } from "./saved-reviews";
import { createThreadService } from "./thread-service";
import { createThreadSubagents } from "./thread-subagents";
import {
  createTranscriptFeeds,
  findTranscript,
  readTranscriptPage,
  transcriptPoint,
  transcriptTurns,
} from "./agent-transcripts";
import { AgentInbox } from "./agent-inbox";
import { createQueuedMessages } from "./queued-messages";
import {
  agentEnvironment as startedAgentEnvironment,
  CONTINUE_TURN,
  findAgents,
  OwnedSessions,
  type RunnableAgent,
} from "./owned-sessions";
import { loadShellEnvironment, shellEnvironment, withoutClaudeSession } from "./shell-environment";
import { createChartSources, sourcesOf } from "./chart-sources";
import type { createDashboards as createDashboardsType } from "./dashboards";
import type { createPalettes as createPalettesType } from "./palettes";
import { createDashboardHistory } from "./dashboard-history";
import { createAgentStatus } from "./agent-status";
import { createSessionIndex } from "./session-index";
import { createThreadStore } from "./thread-store";
import { createThreadComments } from "./thread-comments";
import { migrateTabs } from "./thread-migration";
import { isDesktopAgy } from "../shared/found-sessions";
import { desktopPage, desktopVideoRoot } from "./agy-transcript";
import { userHome } from "./service/discover";
import { desktopAntigravity, listAntigravity } from "./agy-history";
import { createCodexHistory } from "./codex-history";
import {
  discoveryKey,
  createSessionSearch,
  sessionEntry,
  type SessionInfo,
} from "./session-search";
import { createCheckoutWork } from "./checkout-work";
import { createPullRequestLinks } from "./pull-request-links";
import {
  codeHosts,
  createHostProbe,
  findEditors,
  hostKind,
  launchEditor,
  listedEditors,
  openInLinks,
  openInSettings,
  type Editor,
} from "./open-in";
import { createSettingsFile, SETTING_KEY, settingsPath, type Settings } from "./settings-file";
import { autoCompactOf } from "../shared/agent-defaults";
import { createThreadFeed } from "./thread-feed";
import { createCheckoutChanges } from "./checkout-changes";
import { createSessionEdits } from "./session-edits";
import { createSessionUsage } from "./session-usage";
import { createUsageReport } from "./usage-report";
import { usageReportRoutes } from "../shared/usage-report";
import { usageRoutes } from "../shared/model-usage";
import { chartRoutes } from "../shared/charts";
import { dashboardPath, dashboardRoutes, type ShownDashboard } from "../shared/dashboards";
import { paletteRoutes } from "../shared/palettes";
import { createGrafana, createGrafanaSettings, createGrafanaTokens } from "./grafana";
import {
  foundUpdateSchema,
  sessionAdoptSchema,
  sessionFindSchema,
  type SessionAdopt,
  type SessionAdopted,
} from "../shared/found-sessions";
import {
  ownedActionSchema,
  ownedStartSchema,
  sessionForkSchema,
  type SessionForked,
} from "../shared/owned-session";
import {
  threadCloseSchema,
  threadIdSchema,
  threadMarksSchema,
  threadNextSchema,
  threadOpenSchema,
  threadNameSchema,
  threadPinSchema,
  threadLaterSchema,
  threadSeenSchema,
  threadSlug,
  threadStartSchema,
  threadTitle,
  intoWorktree,
  parseSessionKey,
  sessionKey,
  REVIEW_ID,
  threadOfReview,
} from "../shared/threads";
import {
  agentMessageInputSchema,
  type AgentInboxState,
  type AgentMessage,
  type DraftComment,
  type SentComment,
  type SessionPlace,
} from "../shared/agent-inbox";
import type { SessionEvent } from "../shared/agent-session";
import {
  agentName,
  fileCommentMutationSchema,
  reviewKeySchema,
  savedReviewCreateSchema,
  savedReviewDetailsSchema,
  reviewCheckout,
  type AgentSession,
  type CapturedReviewTarget,
  type PullRequestState,
  type SavedReviewCreate,
} from "../shared/saved-review";
import { defaultStateDirectory, getPersistentToken, publishConnection } from "./runtime/connection";
import { readTurns, threadText, transcriptEvents } from "./thread-read";
import { medCommand } from "./runtime/med-command";
import { ownedEnvironment, writeMedCommand } from "./thread-agents";
import { lastSaid } from "../shared/comment-thread";

import type { ServiceManager } from "./service/manager";

export interface StartHostOptions {
  service?: ServiceManager;
  assets?: EmbeddedAssets;
  repo: string;
  fileMode?: boolean;
  repos?: readonly string[];
  port?: number;
  open?: boolean;
  webRoot?: string;
  initialComparison?: Comparison;
  allowedInputPaths?: readonly string[];
  onClose?: () => Promise<void>;
  search?: SearchOptions;
  stateDir?: string;
  /** Shows a file in the system file manager; tests replace it. */
  reveal?: (path: string) => void;
  /**
   * The settings file. Med's own state folder uses ~/.config/med/settings.json;
   * another state folder, such as a trial's or a test's, keeps its own
   * settings.json in that folder, so it never changes the reader's Med.
   */
  settingsPath?: string;
  /** Reads a Keychain item, as a Grafana's token; tests replace it. */
  keychain?: (item: string) => Promise<string>;
  /** Open in's editors, code hosts, and launches; tests replace them. */
  openIn?: {
    editors?(): Promise<Editor[]>;
    isGitHub?(host: string): Promise<boolean>;
    launch?(editor: Editor, file: string, line: number): void;
  };
  /** The agents Med can start; tests replace the installed ones. */
  agents?: () => Promise<RunnableAgent[]>;
  /** The GitHub CLI that opens pull requests; tests give a fake one. */
  gh?: { command: string; args: string[] };
  /** deps.dev's origin for dependency lookups; tests give a local server. */
  dependencyApi?: string;
  /** The command that runs this Med again; agents that Med starts get it as `med`. */
  cli?: readonly string[];
  /** Whether the thread list shows sessions that no review names, until the
   * reader chooses (default true). The CLI turns it off for a state folder
   * other than Med's own, so that a second Med lists only its own threads. */
  foundSessions?: boolean;
  /** Offer Antigravity (`agy`), where it is installed: on unless `MED_AGY=0`. */
  agy?: boolean;
  /** Pull each repository's base branch now and then (`BasePulls`): on for
   * Med's own service and review, off for tests and another state folder.
   * Tests give their own times. */
  basePull?: boolean | { delayMs?: number; intervalMs?: number };
  /** How often the thread list's states update while a window listens
   * (default 1.5 s); tests read them sooner. */
  statusMs?: number;
  /** Repository watchers. Tests turn file events off, change the safety
   * check, and learn when a watcher that sees file edits is ready. */
  watch?: WatchOptions & { onReady?: (repo: string) => void };
  /** PID of a previous Med server currently shutting down on this port. */
  replacePid?: number;
  /** Runs as soon as the TCP listening socket and connection file are released during close(). */
  onPortReleased?: () => Promise<void> | void;
  /** An HTTP server already bound by `med serve` so control-plane routes answer before full host modules finish loading. */
  prebound?: {
    server: ReturnType<typeof createServer>;
    sockets: Set<Socket>;
    port: number;
    token: string;
    instance: string;
    clearConnection: () => Promise<void>;
    attach: (
      handle: (request: IncomingMessage, response: ServerResponse) => void,
      upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void,
    ) => void;
  };
}
export interface RunningHost {
  url: string;
  token: string;
  port: number;
  close(): Promise<void>;
}
/** Shows a path in Finder, Explorer, or the Linux file manager. */
function revealInFileManager(path: string) {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", ["-R", path]]
      : process.platform === "win32"
        ? ["explorer.exe", [`/select,${path}`]]
        : ["xdg-open", [dirname(path)]];
  const child = spawn(command, args, { stdio: "ignore", detached: true, shell: false });
  child.on("error", () => {
    /* The file manager is optional; the request already succeeded. */
  });
  child.unref();
}
const MAX_BODY = 128 * 1024;
/** Definitions that a hover shows; `gd` lists all of them. */
const MAX_HOVER_DEFINITIONS = 3;
// A prompt holds up to 100,000 characters; UTF-8 can need four bytes for one.
const MAX_PROMPT_BODY = 512 * 1024;
// A guide holds up to 200,000 characters of JSON.
const MAX_GUIDE_BODY = 1024 * 1024;
// A message to an agent can hold ten images of 5 MB, in base64.
const MAX_AGENT_MESSAGE_BODY = 72 * 1024 * 1024;
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

async function readBody(request: IncomingMessage, limit = MAX_BODY) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const data of request) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    bytes += chunk.byteLength;
    if (bytes > limit)
      throw new HostError("payload-too-large", "The request body exceeds its size limit.", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HostError("invalid-json", "The request body must be JSON.");
  }
}

/**
 * Whether a checkout's working changes differ from their capture: another
 * HEAD, another patch, or another set of changed files, such as a new image.
 */
function captureChanged(saved: ReviewResponse, live: ReviewResponse) {
  const files = (review: ReviewResponse) =>
    review.files
      .map((file) => `${file.status} ${file.path}`)
      .sort()
      .join("\n");
  return saved.base !== live.base || saved.patch !== live.patch || files(saved) !== files(live);
}

function json(response: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(payload);
}

/** Serve one local review process; Git operations never change the checkout. */

export async function startHost(options: StartHostOptions): Promise<RunningHost> {
  let repository: Repository;
  try {
    if (options.service) throw new Error("Managed sources use an explicit catalogue.");
    repository = { ...(await resolveRepository(resolve(options.repo))), git: true };
  } catch (error) {
    if (
      !options.fileMode &&
      options.initialComparison?.kind !== "patch" &&
      options.initialComparison?.kind !== "files"
    )
      throw error;
    const path = await realpath(resolve(options.repo));
    if (!(await stat(path)).isDirectory())
      throw new HostError("invalid-directory", "Choose an input directory.");
    repository = {
      path,
      name: basename(path),
      head: "",
      branch: "File comparison",
      shallow: false,
      git: false,
    };
  }
  const token =
    options.prebound?.token ??
    (options.stateDir
      ? await getPersistentToken(options.stateDir)
      : randomBytes(32).toString("base64url"));
  const tokenDigest = createHash("sha256").update(token).digest();
  // Names this server process, so a page can tell when a restart has finished.
  const instance = options.prebound?.instance ?? randomBytes(8).toString("hex");
  const reviews = new ReviewService(
    new Set((options.allowedInputPaths ?? []).map((path) => resolve(path))),
  );
  const notes = new NoteService(reviews);
  const symbols = new FileSymbolService();
  const workingSymbols = new WorkingTreeSymbols();
  /** Symbols in a checkout's working files. They read again only when the
   * checkout's files or Git state changed; see `checkoutState`. */
  const projectSymbols = async (repo: string, query: string, signal: AbortSignal) =>
    workingSymbols.search(
      repo,
      query,
      signal,
      await checkoutState(repo, true).catch(() => undefined),
    );
  /** The definitions of a name that a hover shows: in its own file first,
   * then in the project, as `gd` looks; each with its declaration and doc
   * comment from its file. */
  const hoverSymbol = async (
    input: SymbolHoverRequest,
    signal: AbortSignal,
  ): Promise<SymbolHover> => {
    const base = {
      source: input.source,
      path: input.path,
      identity: input.identity,
      name: input.name,
      definitions: [],
      more: 0,
    };
    const exact = (search: SymbolSearch) =>
      search.matches
        .filter((match) => match.name === input.name)
        .map((match) => ({ match, source: search.resultSource ?? search.source }));
    const local = await symbols.search(
      { source: input.source, path: input.path, identity: input.identity, query: input.name },
      signal,
    );
    // A diff's side names no identity: its version is the commit's, or the
    // working tree's now.
    if (input.identity && local.identity !== input.identity)
      return { ...base, unavailable: local.unavailable ?? "This file changed." };
    let found = exact(local);
    let unavailable = local.unavailable;
    if (!found.length) {
      const project =
        (input.source.kind === "worktree" &&
          (await projectSymbols(input.source.repo, input.name, signal))) ||
        (await registry.withSearch(input.source.repo, (search) =>
          search.symbols(input.source, input.name, signal),
        ));
      found = exact(project);
      unavailable = project.unavailable;
    }
    const reads = new Map<string, Promise<BrowseRead | undefined>>();
    const definitions = await Promise.all(
      found.slice(0, MAX_HOVER_DEFINITIONS).map(async ({ match, source }) => {
        const key = JSON.stringify([source, match.path]);
        let read = reads.get(key);
        if (!read) {
          read = readBrowse(source, match.path, signal).catch(() => undefined);
          reads.set(key, read);
        }
        const file = await read;
        const text =
          file?.kind === "text" && file.text !== undefined
            ? definitionText(file.text, match.line)
            : { signature: [], doc: [] };
        return { ...match, source, ...text };
      }),
    );
    return {
      ...base,
      definitions,
      more: found.length - definitions.length,
      ...(!definitions.length && unavailable ? { unavailable } : {}),
    };
  };
  const localFiles = new LocalFiles();
  const temporaryState = options.stateDir
    ? undefined
    : await mkdtemp(join(tmpdir(), "med-reviews-"));
  // The Superagent's folder (superagent.ts), which the lists of repositories
  // leave out.
  const superagentPath = superagentFolder(options.stateDir ?? temporaryState!);
  let superagentReal = existsSync(superagentPath) ? await realpath(superagentPath) : superagentPath;
  const isSuperagentRepo = (path: string) => path === superagentReal || path === superagentPath;
  const visibleRepositories = () =>
    registry.snapshot().filter((entry) => !isSuperagentRepo(entry.path));
  // The threads: tabs and the archive (thread-store.ts). Past the byte
  // budget, the reviews of the threads archived first give up their captures.
  const store = createThreadStore({
    file: join(options.stateDir ?? temporaryState!, "threads.json"),
  });
  const reviewFiles = new ReviewFiles(join(options.stateDir ?? temporaryState!, "review-files"));
  const savedReviews = new SavedReviewStore(join(options.stateDir ?? temporaryState!, "reviews"), {
    evictable: () => threads.archivedReviews(),
    evicted: () => {},
  });
  // Comments on lines of files, by thread (thread-comments.ts).
  const threadComments = createThreadComments(
    join(options.stateDir ?? temporaryState!, "thread-comments"),
  );
  const inbox = new AgentInbox(join(options.stateDir ?? temporaryState!, "agent-messages"));
  const inboxStreams = new Set<ServerResponse>();
  const imageDirectory = join(options.stateDir ?? temporaryState!, "images");
  void pruneImages(imageDirectory);
  const bin = options.cli ? join(options.stateDir ?? temporaryState!, "bin") : undefined;
  const deferStartup = Boolean(options.service);
  /** The environment of an agent that Med starts, in a thread when the review has a key. */
  const agentEnvironment = (key: string | undefined, repo: string) =>
    ownedEnvironment({
      port,
      ...(options.stateDir ? { stateDir: options.stateDir } : {}),
      ...(bin ? { bin } : {}),
      ...(key ? { thread: { key, repo } } : {}),
    });
  // Med's settings file. The agents' defaults in it (agent-defaults.ts) are
  // read as each agent starts and as an ACP agent's turn ends: Med keeps
  // the file's settings as they are now.
  const settingsFile = createSettingsFile(
    options.settingsPath ??
      (options.stateDir && resolve(options.stateDir) === defaultStateDirectory()
        ? settingsPath()
        : join(options.stateDir ?? temporaryState!, "settings.json")),
  );
  let settingsNow: Settings = {};
  const readSettings = () =>
    void settingsFile.snapshot().then(
      (snapshot) => (settingsNow = snapshot.settings),
      () => {},
    );
  const stopSettings = settingsFile.subscribe(readSettings);
  // Sessions that Med starts. ACP sessions keep their updates in the state
  // directory, and the sessions from before a restart come back first.
  const ownedSessions = new OwnedSessions({
    agents: options.agents ?? (() => findAgents(options.stateDir)),
    holderDirectory: join(options.stateDir ?? temporaryState!, "agents"),
    logDirectory: join(options.stateDir ?? temporaryState!, "sessions"),
    offersFile: join(options.stateDir ?? temporaryState!, "agent-offers.json"),
    recordsFile: join(options.stateDir ?? temporaryState!, "owned-sessions.json"),
    environment: agentEnvironment,
    autoCompact: (agent) => autoCompactOf(settingsNow, agent),
    agy: options.agy ?? process.env.MED_AGY !== "0",
  });
  const initEnvironment = async () => {
    await Promise.all([
      bin ? writeMedCommand(bin, options.cli!) : undefined,
      // The login service reads the user's shell environment before any agent
      // starts, so agents get the tokens and PATH that a terminal gives them.
      loadShellEnvironment(),
      settingsFile.snapshot().then(
        (snapshot) => (settingsNow = snapshot.settings),
        () => {},
      ),
    ]);
    await ownedSessions.restore();
  };
  if (!deferStartup) await initEnvironment();
  /** The history of a fork before its first prompt, which has no transcript
   * yet: the transcript of the session that it forks, up to the fork's
   * message (`end`, a byte offset). */
  const forkSource = async (session: AgentSession) => {
    const point = ownedSessions.forkPoint(session.id);
    if (!point || session.agent !== "claude") return undefined;
    const parent: AgentSession = { agent: "claude", id: point.of, cwd: session.cwd };
    const path = await findTranscript(parent);
    if (!path) return undefined;
    const end = point.at ? (await transcriptPoint(path, point.at))?.end : (await stat(path)).size;
    return end === undefined ? undefined : { session: parent, path, end };
  };
  /**
   * The review's sessions that Med does not run now, or restored without a
   * process: those that another process has open, such as Claude Code in a
   * terminal or a thread in Codex Desktop, with where each is open, and the
   * Claude sessions that a message resumes in Med. Med cannot type into
   * another process: the reader sees the thread, and Fork in Med forks it.
   */
  const writerOf = (session: AgentSession) => {
    const runner = ownedSessions.get(session.id);
    if (
      session.agent === "claude" &&
      (!runner || (runner.dormant() && runner.state().status !== "exited"))
    )
      return { agent: "claude" as const, id: session.id };
    if (session.agent === "codex" && (!runner || runner.dormant()))
      return { agent: "codex" as const, id: session.id };
    const agy =
      session.agent === "acp" &&
      runner?.dormant() &&
      ownedSessions.externalConversation(session.id);
    return agy ? { agent: "agy" as const, id: agy } : undefined;
  };
  const sessionPlaces = async (sessions: readonly AgentSession[] = [], maxAgeMs = 1000) => {
    const ids: string[] = [];
    const writers = new Map<"codex" | "agy", Map<string, string>>();
    for (const session of sessions) {
      const writer = writerOf(session);
      if (!writer) continue;
      if (writer.agent === "claude") ids.push(writer.id);
      else {
        const group = writers.get(writer.agent) ?? new Map<string, string>();
        group.set(writer.id, session.id);
        writers.set(writer.agent, group);
      }
    }
    const [running, locks] = await Promise.all([
      ids.length ? ownedSessions.elsewhere(ids, maxAgeMs) : new Map<string, SessionPlace>(),
      Promise.all(
        [...writers].map(async ([agent, group]) => {
          const held = await ownedSessions.externalLocks(agent).catch(() => new Set<string>());
          return [...group].flatMap(([id, key]) =>
            held.has(id) ? [[key, "other-app"] as const] : [],
          );
        }),
      ),
    ]);
    return {
      elsewhere: Object.fromEntries<SessionPlace>([...running, ...locks.flat()]),
      resumable: ids.filter((id) => !running.has(id)),
    };
  };
  // Messages that came while an agent that Med runs worked.
  const queuedMessages = createQueuedMessages({
    inbox,
    runner: (sessionId) => ownedSessions.get(sessionId),
  });
  const initQueued = async () => {
    for (const { reviewId, sessionId } of await inbox.queued())
      queuedMessages.watch(reviewId, sessionId);
  };
  if (!deferStartup) await initQueued();
  const ownedStreams = new Set<ServerResponse>();
  const codexReviews = new CodexReviews();
  const reviewStatus = createAgentStatus({
    owned(sessionId) {
      const runner = ownedSessions.get(sessionId);
      return (
        runner && {
          state: runner.state(),
          updatedAt: ownedSessions.updatedAt(sessionId),
          changedAt: ownedSessions.changedAt(sessionId),
        }
      );
    },
    logPath: (sessionId) =>
      join(options.stateDir ?? temporaryState!, "sessions", `${sessionId}.jsonl`),
  });
  // The windows' thread lists.
  const threadStreams = new Set<ServerResponse>();
  // The `med thread wait` requests that wait for the next list.
  const threadWaits = new Set<(text: string | undefined) => void>();
  /**
   * A token that stays the same while a checkout's commits, and with
   * `working` its files, stay the same (repository/cache.ts,
   * repository/events.ts). The registry and the revisions come later in
   * this function; a call before them fails, and the caller reads Git.
   */
  async function checkoutState(checkout: string, working: boolean) {
    const metadata = await registry.gitState(checkout);
    if (!metadata || !working) return metadata;
    const files = revisions.token(checkout);
    return files && `${files}\n${metadata}`;
  }
  // The thread list reads again when a checkout's counts or work change. The
  // feed comes later in this function.
  let listChanged = () => {};
  // The counts of each thread's live Changes, for its row. Reads run only
  // when the checkout's Git state or files changed.
  const checkoutChanges = createCheckoutChanges({
    state: (checkout) => checkoutState(checkout, true),
    onChange: () => listChanged(),
  });
  // The files that each agent session edited, for "Only this session's files",
  // and the commands that wrote generated files.
  const sessionEdits = createSessionEdits();
  // The Usage page: every session's spend on this Mac (usage-report.ts).
  const usageReport = createUsageReport({
    cachePath: join(options.stateDir ?? temporaryState!, "usage-hours.json"),
    logs: join(options.stateDir ?? temporaryState!, "sessions"),
  });
  const sessionUsage = createSessionUsage({
    logs: (sessionId) =>
      join(options.stateDir ?? temporaryState!, "sessions", `${sessionId}.jsonl`),
  });
  // Dependency licences and release dates, once the reader turns them on.
  const dependencyInfo = createDependencyInfo({
    stateDir: options.stateDir ?? temporaryState!,
    api: options.dependencyApi,
  });
  // Every agent session that Med lists, from its transcript: where it works
  // now, and the recent ones that worked in a registered repository.
  const found = createSessionIndex({
    repositories: () => registry.snapshot(),
    refreshRepositories: () => registry.list(),
    settingsFile: join(options.stateDir ?? temporaryState!, "found-sessions.json"),
    shown: options.foundSessions ?? true,
  });
  await found.restore();
  // Sessions of any age, for `med thread find` and `med thread adopt`.
  const codexHistory = createCodexHistory(async () =>
    (await (options.agents?.() ?? findAgents(options.stateDir))).find(
      (agent) => agent.kind === "codex" && agent.available,
    ),
  );
  const sessionSearch = createSessionSearch({
    desktop: async () => {
      if (!ownedSessions.agy) return [];
      const rows = await desktopAntigravity();
      const project = found.projectNames();
      return rows.filter((row) => row.cwd && project(row.cwd));
    },
    indexed: async (desktopOnly) => {
      const antigravity = async () => {
        if (desktopOnly || !ownedSessions.agy) return [];
        const cli = (await (options.agents?.() ?? findAgents(options.stateDir))).find(
          (agent) => agent.kind === "agy" && agent.available,
        );
        return cli ? listAntigravity(cli) : [];
      };
      return (
        await Promise.all([codexHistory.list().catch(() => []), antigravity().catch(() => [])])
      ).flat();
    },
    codexNames: () => found.codexNames(),
  });
  /** Sessions for the API, with their threads and registered repositories. */
  const sessionEntries = async (sessions: readonly SessionInfo[]) => {
    const lookup = threads.sessionLookup();
    return Promise.all(
      sessions.map(async (session) => {
        const place = session.cwd ? await found.locate(session.cwd, false) : undefined;
        const thread = lookup(discoveryKey(session));
        const repository = place?.checkout?.repository.name;
        return sessionEntry(session, {
          ...(thread && { thread }),
          ...(repository && { repository }),
        });
      }),
    );
  };
  // Each thread's work that its base branch does not have yet.
  // Reads run only when a checkout's Git state or, for working changes, its
  // files changed (repository/cache.ts, repository/events.ts).
  const checkoutWork = createCheckoutWork({
    state: checkoutState,
    onChange: () => listChanged(),
  });
  // The open pull request of a tab's branch, for a thread that has none yet.
  const settingsStreams = new Set<ServerResponse>();
  // Grafanas for the charts in replies: their addresses are settings, and
  // each token is in the Keychain, or in a file of its own beside the
  // settings, which only this user reads. Med never sends one to a page.
  const grafanaSettings = createGrafanaSettings({
    settings: settingsFile,
    tokens: createGrafanaTokens(join(dirname(settingsFile.path), "grafana-tokens.json")),
    ...(options.keychain ? { keychain: options.keychain } : {}),
  });
  const grafana = createGrafana({
    sites: grafanaSettings.sites,
    token: grafanaSettings.token,
    cacheDir: join(options.stateDir ?? temporaryState!, "charts"),
  });
  // Charts whose links a command of the user's reads (charts.sources), in
  // the user's shell environment, as the agents Med starts have it.
  const chartSources = createChartSources({
    settings: settingsFile,
    cacheDir: join(options.stateDir ?? temporaryState!, "chart-sources"),
    env: () => ({ ...withoutClaudeSession(process.env), ...shellEnvironment() }),
  });
  // Dashboards: files in the repositories Med knows and in a folder beside
  // the settings, whose panels read through the chart sources above.
  // Loaded lazily on first dashboard request to keep yaml out of boot.
  let dashboardsPromise: Promise<ReturnType<typeof createDashboardsType>> | undefined;
  const getDashboards = () =>
    (dashboardsPromise ??= import("./dashboards").then(({ createDashboards }) =>
      createDashboards({
        folder: join(dirname(settingsFile.path), "dashboards"),
        repositories: () => visibleRepositories(),
        sources: async () => sourcesOf((await settingsFile.snapshot()).settings),
        readLink: (input, signal) => chartSources.read(input, signal),
        readGrafana: (input, signal) => grafana.panel(input, signal),
      }),
    ));
  // The values each dashboard showed, for its History menu, in every window.
  const dashboardHistory = createDashboardHistory(
    join(options.stateDir ?? temporaryState!, "dashboard-history.json"),
  );
  // Custom palettes (`*.palette.yaml`): cached step sources + zoxide frecency.
  let palettesPromise: Promise<ReturnType<typeof createPalettesType>> | undefined;
  const getPalettes = () =>
    (palettesPromise ??= import("./palettes").then(({ createPalettes }) =>
      createPalettes({
        folder: join(dirname(settingsFile.path), "palettes"),
        cacheDir: join(options.stateDir ?? temporaryState!, "palette-cache"),
        frecencyFile: join(options.stateDir ?? temporaryState!, "palette-frecency.json"),
        repositories: () => visibleRepositories(),
        env: () => ({ ...withoutClaudeSession(process.env), ...shellEnvironment() }),
      }),
    ));
  const pullRequestLinks = createPullRequestLinks({
    gh: options.gh ?? { command: "gh", args: [] },
    refs: (checkout) => checkoutState(checkout, false),
    async link(reviewId, pull) {
      // The agent or the reader can link one first.
      if ((await savedReviews.get(reviewId)).pullRequestUrl) return;
      await savedReviews.details(reviewId, {
        pullRequestUrl: pull.url,
        pullRequestTitle: pull.title,
      });
      listChanged();
    },
  });
  // What GitHub said last of each pull request, from the reads that a review
  // on screen or a pull request's job makes. The thread list names it beside
  // each review, and asks GitHub nothing itself.
  const pullStates = new Map<string, PullRequestState>();
  const rememberPull = (url: string, state: PullRequestState | undefined) => {
    if (!state || pullStates.get(url) === state) return;
    pullStates.set(url, state);
    listChanged();
  };
  // The tabs and history; the thread list polls only the tabs.
  const threads = createThreadService({
    savedReviews,
    store,
    sessions: found,
    repositories: visibleRepositories,
    status: reviewStatus,
    lastMessage: (threadId) => inbox.last(threadId),
    unsent: (threadId) => unsentCount(threadId),
    owned: () => ownedSessions.sessions(),
    checkoutWork,
    pullRequestLinks,
    checkoutChanges,
    pullRequestState: (url) => pullStates.get(url),
    subagents: createThreadSubagents(),
    removeWorktree: (path, signal) => removeLinkedWorktree(path, signal),
  });

  /**
   * The agent session of a thread, with the folder it works in now: a
   * session thread's, by its key, or the session that handed off a review.
   * Undefined for a review that no session handed off.
   */
  type LocatedSession = { session: AgentSession; path?: string };
  const locateSession = async (id: string): Promise<LocatedSession | undefined> => {
    const parsed = parseSessionKey(id);
    if (!parsed) {
      if (!REVIEW_ID.test(id))
        throw new HostError("thread-not-found", "Med has no thread with this ID.", 404);
      const review = await savedReviews.get(id);
      return review.session && locateSession(sessionKey(review.session));
    }
    // If this session key names an inner agent ID owned by a canonical ACP/Pi
    // runner (e.g. `pi-<pi-uuid>` -> `acp-<med-uuid>`), route to the canonical
    // session so SSE streams and messages never split or spawn a duplicate Pi.
    const canonical = ownedSessions.sessionOfAgentId(parsed.agent, parsed.id);
    if (canonical && canonical.id !== parsed.id) return { session: canonical };
    // Only a session that Med lists: one it keeps or runs, one that handed
    // off a review, or one it found. Med does not read other transcripts.
    const kept = store.entry(id)?.session ?? ownedSessions.get(parsed.id)?.session;
    if (
      !kept &&
      !found.found().some((session) => session.key === id) &&
      !(await threads.reviewsOf(id)).length
    )
      throw new HostError("thread-not-found", "Med has no thread with this ID.", 404);
    const read =
      parsed.agent === "acp"
        ? undefined
        : await found.session({ agent: parsed.agent, id: parsed.id }).catch(() => undefined);
    const base = kept ?? (read && { agent: read.agent, id: read.id, cwd: read.cwd });
    if (!base) throw new HostError("thread-not-found", "Med has no thread with this ID.", 404);
    return { session: read?.cwd ? { ...base, cwd: read.cwd } : base, path: read?.path };
  };
  const threadSession = async (id: string) => (await locateSession(id))?.session;
  const requireLocation = async (id: string) => {
    const location = await locateSession(id);
    if (!location)
      throw new HostError("session-not-found", "This thread has no agent session.", 404);
    return location;
  };
  const requireSession = async (id: string) => (await requireLocation(id)).session;

  // The session index just checked the transcript while resolving cwd. Reuse
  // that path within the request so a page, a stream and an agent read don't
  // each walk every day of Codex history again. If the file moved, locate it
  // from scratch. The path stays out of the AgentSession we give to clients.
  const sessionFile = async (id: string) => {
    const { session, path } = await requireLocation(id);
    return {
      session,
      path: path ?? (session.agent === "acp" ? undefined : await findTranscript(session)),
    };
  };

  /** The key that a thread's agent hands its reviews off with: its newest
   * review's, else a slug of its title. A pull request added to the thread
   * keeps its own key, which is the thread's only when Med started the
   * session on that pull request. */
  const threadKey = async (threadId: string) => {
    const reviews = await threads.reviewsOf(threadId);
    const session = parseSessionKey(threadId);
    const started = session && ownedSessions.keyOf(session.id);
    const keyed = reviews.find(
      (review) => review.key && (!isPullReviewKey(review.key) || review.key === started),
    )?.key;
    if (keyed) return keyed;
    if (started) return started;
    const entry = threads.entry(threadId);
    return threadSlug(entry?.name ?? entry?.title ?? reviews[0]?.title ?? "thread");
  };
  /** Open message boxes read a review's comments again: its thread's. */
  const touchReview = async (reviewId: string) => {
    const thread = await threads.threadOf(reviewId).catch(() => undefined);
    if (thread) inbox.touch(thread);
  };
  /**
   * The message for a thread's comments: each review's, then the comments on
   * files, then how to answer one. `include` names the comments; without it,
   * every open one.
   */
  const threadFeedback = async (threadId: string, include?: ReadonlySet<string>) => {
    const parts: string[] = [];
    const out = new Map<string, { version: string; comment: SentComment }>();
    const ids: string[] = [];
    let count = 0;
    let example: string | undefined;
    for (const review of await threads.reviewsOf(threadId)) {
      const part = await savedReviews.feedback(review.id, include, { help: false });
      ids.push(...part.ids);
      if (!part.count) continue;
      parts.push(part.text);
      count += part.count;
      example ??= part.example;
      for (const [id, thread] of part.threads) out.set(id, thread);
    }
    const files = await threadComments.feedback(threadId, include, ids);
    if (files.count) {
      parts.push("# Comments on files", "", ...files.lines);
      count += files.count;
      for (const [id, thread] of files.threads) out.set(id, thread);
    }
    const shown = example ?? files.example;
    if (shown) parts.push(replyHelp(shown, files.example).join("\n"));
    return { text: parts.join("\n"), count, threads: out };
  };
  /** The thread's comments that wait to be sent, and what its revision
   * counts: its reviews' revisions and its comments on files. */
  const threadDrafts = async (
    threadId: string,
    messages: readonly AgentMessage[],
  ): Promise<{ drafts: DraftComment[]; revision: number }> => {
    // A comment is sent when a message holds its version. A message from
    // before versions holds the comments as they were when it was made.
    const versions = new Map<string, Set<string>>();
    const sentAt = new Map<string, string>();
    for (const message of messages)
      for (const id of message.noteIds) {
        const version = message.noteVersions?.[id];
        if (version !== undefined) versions.set(id, (versions.get(id) ?? new Set()).add(version));
        else if ((sentAt.get(id) ?? "") < message.createdAt) sentAt.set(id, message.createdAt);
      }
    const unsent = (comment: { id: string; updatedAt: string }) =>
      !versions.get(comment.id)?.has(comment.updatedAt) &&
      (sentAt.get(comment.id) ?? "") < comment.updatedAt;
    const reviews = await threads.reviewsOf(threadId);
    const comments = (
      await Promise.all(reviews.map((review) => savedReviews.comments(review.id).catch(() => [])))
    ).flat();
    const fileComments = await threadComments.list(threadId);
    return {
      revision:
        reviews.reduce((sum, review) => sum + review.revision, 0) +
        fileComments.reduce((sum, comment) => sum + 1 + comment.replies.length, 0),
      drafts: [
        ...comments.filter(unsent).map((comment) => ({
          id: comment.id,
          path: comment.path,
          line: comment.line,
          ...(comment.endLine ? { endLine: comment.endLine } : {}),
          ...comment.said,
          replies: comment.replies,
        })),
        ...fileComments
          .filter((comment) => !comment.resolved && unsent(comment))
          .map((comment) => ({
            id: comment.id,
            path: comment.path,
            line: comment.line,
            ...(comment.endLine ? { endLine: comment.endLine } : {}),
            ...lastSaid(comment, comment.replies),
            replies: comment.replies.length,
          })),
      ],
    };
  };
  /** What a thread's message box shows: its messages, its comments that wait
   * to be sent, and where its session is open. */
  const threadInbox = async (threadId: string): Promise<AgentInboxState> => {
    const [messages, session] = await Promise.all([
      inbox.messages(threadId),
      threadSession(threadId).catch(() => undefined),
    ]);
    const [places, drafts] = await Promise.all([
      sessionPlaces(session ? [session] : []),
      threadDrafts(threadId, messages),
    ]);
    return {
      messages,
      ...places,
      owned: session && ownedSessions.get(session.id) ? [session.id] : [],
      ...drafts,
    };
  };
  // How many comments wait in each thread's message box, for its row in the
  // sidebar. The thread list asks at each read, so the count is kept while
  // nothing that it reads changed: the reviews, the thread's messages, and
  // the comments on files.
  let fileCommentChanges = 0;
  const unsentCounts = new Map<string, { at: string; count: Promise<number> }>();
  const unsentCount = (threadId: string) => {
    const at = `${savedReviews.changes}:${inbox.revision(threadId)}:${fileCommentChanges}`;
    const kept = unsentCounts.get(threadId);
    if (kept?.at === at) return kept.count;
    if (unsentCounts.size > 512) unsentCounts.clear();
    const count = inbox
      .messages(threadId)
      .then((messages) => threadDrafts(threadId, messages))
      .then(({ drafts }) => drafts.length);
    unsentCounts.set(threadId, { at, count });
    // A read that failed is read again.
    count.catch(() => {
      if (unsentCounts.get(threadId)?.count === count) unsentCounts.delete(threadId);
    });
    return count;
  };

  const watchers = new Map<string, Promise<() => Promise<void>>>();
  const watcherModes = new Map<string, boolean>();
  const browseLiveSources = new Set<string>();
  const retiringWatchers = new Set<Promise<void>>();
  const retireWatcher = (watcher: Promise<() => Promise<void>>) => {
    const stopped = watcher.then((stop) => stop()).catch(() => {});
    retiringWatchers.add(stopped);
    void stopped.finally(() => retiringWatchers.delete(stopped));
    return stopped;
  };
  const streams = new Map<ServerResponse, string>();
  // One stream per open Med window, for news that is not about a repository,
  // such as a review an agent just created.
  const windows = new Set<ServerResponse>();
  /** The dashboard that the reader's window shows, or showed last. */
  let shownDashboard: ShownDashboard | undefined;
  const sessionStreams = new Set<ServerResponse>();
  // Streams of one transcript share its follower.
  const { follow: followTranscript, close: closeTranscripts } = createTranscriptFeeds();
  // One stream per page that carries the streams above as channels.
  const lives = new Map<
    string,
    {
      response: { write(text: string): unknown; end(): void; readonly writableEnded: boolean };
      channels: Map<string, ChannelResponse>;
    }
  >();
  /** Session updates per server event; the browser reads events up to 4 MiB. */
  const SESSION_EVENT_BYTES = 1024 * 1024;
  // One thread list for all windows; a change to the tabs sends it at once,
  // and its states update every `statusMs`.
  // Presence is decorative. Never block the first list or the transcript
  // on process inspection. One background batch serves all open windows.
  // Send and resume continue to check the current writer independently.
  let places = new Set<string>();
  let checkingPlaces = false;
  let nextCheck = 0;
  const threadFeed = createThreadFeed({
    list: async () => {
      const list = await threads.list();
      const sessions = list.threads.flatMap(({ session }) =>
        session && writerOf(session) ? [session] : [],
      );
      const present = sessions.map(sessionKey);
      if (!checkingPlaces && sessions.length && Date.now() >= nextCheck) {
        checkingPlaces = true;
        void sessionPlaces(sessions)
          .then(({ elsewhere }) => {
            const next = new Set(
              sessions.filter((s) => Object.hasOwn(elsewhere, s.id)).map(sessionKey),
            );
            if (present.some((id) => places.has(id) !== next.has(id))) threadFeed.changed();
            places = next;
          })
          .catch(() => {
            places.clear();
          })
          .finally(() => {
            nextCheck = Date.now() + 4000;
            checkingPlaces = false;
          });
      }
      for (const thread of list.threads) {
        const writer = thread.session && places.has(thread.id) && writerOf(thread.session);
        if (writer) thread.externalWriter = writer.agent;
      }
      return list;
    },
    intervalMs: options.statusMs ?? 1500,
  });
  store.subscribe(() => threadFeed.changed());
  savedReviews.subscribe(() => threadFeed.changed());
  threadComments.subscribe((threadId) => {
    inbox.touch(threadId);
    // The thread's row counts its comments that wait.
    fileCommentChanges++;
    threadFeed.changed();
  });
  // An agent lives as long as its thread's tab: the sessions of closed tabs
  // go to OwnedSessions.release, which stops their agents when idle.
  let releasing: Promise<void> | undefined;
  let releaseAgain = false;
  const releaseClosedTabs = () => {
    if (releasing) {
      releaseAgain = true;
      return;
    }
    releasing = (async () => {
      const closed = new Map<string, number>();
      for (const entry of store.closed()) {
        const session = parseSessionKey(entry.id);
        if (session) closed.set(session.id, entry.closedAt);
      }
      ownedSessions.release(closed);
    })()
      .catch(() => {})
      .finally(() => {
        releasing = undefined;
        if (!releaseAgain) return;
        releaseAgain = false;
        releaseClosedTabs();
      });
  };
  store.subscribe(releaseClosedTabs);
  listChanged = () => threadFeed.changed();
  const activeRequests = new Map<AbortController, Set<string>>();
  // Each checkout's revision: watcher events change it at once.
  const revisions = new CheckoutRevisions();
  // Answers from Git metadata stay while the family's Git signature is the
  // same; answers from working files also need a watcher that sees edits.
  const checkoutInfo = new Memo<Awaited<ReturnType<typeof resolveRepository>>>();
  const targetsCache = new Memo<Awaited<ReturnType<typeof gitTargets>>>();
  const browseCache = new Memo<Awaited<ReturnType<typeof listBrowse>>>(32);
  const driftCache = new Memo<boolean>();
  // A live comparison's last review (its ID), while its checkout's token is
  // the same: Changes that open again load without Git.
  const liveReviews = new Map<string, { token: string; id: string }>();
  const loadLive = async (request: ReviewRequest, signal: AbortSignal) => {
    const key = JSON.stringify(request);
    // The token comes before the read, so a change during it reads again.
    const token = await checkoutState(request.repo, true).catch(() => undefined);
    const hit = liveReviews.get(key);
    if (token !== undefined && hit?.token === token) {
      // The loader can drop a review; then this loads again.
      const kept = (() => {
        try {
          return reviews.get(hit.id).response;
        } catch {
          return undefined;
        }
      })();
      // A review's ID names its diff, so two bases with the same merge base
      // share one review, which keeps the comparison and label of the last load.
      if (kept && comparisonKey(kept.comparison) === comparisonKey(request.comparison)) {
        liveReviews.delete(key);
        liveReviews.set(key, hit);
        return { ...kept, metrics: { ...kept.metrics, cacheHit: true, gitMs: 0 } };
      }
    }
    const review = await reviews.load(request, signal);
    if (token === undefined) liveReviews.delete(key);
    else liveReviews.set(key, { token, id: review.id });
    while (liveReviews.size > 64) liveReviews.delete(liveReviews.keys().next().value!);
    return review;
  };
  let closing = false;
  let port = 0;
  let expensiveRequests = 0;
  // The last request of each stream that a page names, such as a search as
  // the user types. A newer one stops it: Bun does not tell the host when the
  // browser cancels a request, and the old work would hold its slot.
  const latestRequests = new Map<string, () => void>();
  const embeddedAssets =
    options.assets ?? (globalThis as { __medAssets?: StartHostOptions["assets"] }).__medAssets;
  const readAsset = createAssetReader(embeddedAssets);
  const webRoot =
    options.webRoot ??
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      fileURLToPath(import.meta.url).includes("/dist/assets/") ? "../web" : "web",
    );
  // A rebuild while the host runs leaves old server code serving new pages.
  const codeChanged = createCodeCheck();
  const currentWebEntry = async () => {
    try {
      const html =
        (await embeddedAssets?.("/index.html")) ?? (await readFile(join(webRoot, "index.html")));
      return html instanceof Uint8Array ? webEntry(Buffer.from(html).toString("utf8")) : null;
    } catch {
      return null;
    }
  };

  /** Ends the event streams and file watchers of checkouts that are gone. */
  const forgetCheckouts = async (paths: ReadonlySet<string>) => {
    for (const [stream, path] of streams)
      if (paths.has(path)) {
        stream.end();
        streams.delete(stream);
      }
    for (const path of paths) {
      const watcher = watchers.get(path);
      watchers.delete(path);
      watcherModes.delete(path);
      browseLiveSources.delete(path);
      if (watcher) await retireWatcher(watcher);
    }
  };
  const registry = new RepositoryRegistry(options.search, async (id, paths) => {
    for (const [abort, owners] of activeRequests) if (owners.has(id)) abort.abort();
    await forgetCheckouts(paths);
    reviews.removeRepositories(paths);
    notes.removeRepositories(paths);
  });
  // The base branches stay up to date unless the reader turns
  // `sources.pullBase` off; POST /api/base-pulls pulls now.
  const basePulls = new BasePulls(
    {
      repositories: () => registry.snapshot(),
      enabled: async () => (await settingsFile.snapshot()).settings["sources.pullBase"] !== false,
      refresh: () => registry.list(),
    },
    typeof options.basePull === "object" ? options.basePull : {},
  );
  /** Removes a linked worktree with `git worktree remove`. Git keeps one with
   * changes; an agent that works there keeps it too. */
  const removeLinkedWorktree = async (input: string, signal: AbortSignal) => {
    // Not requireRepo: the request ends after the path leaves the registry.
    const { path } = await registry.require(input, signal);
    const agents = ownedSessions.within(path);
    if (agents.some((runner) => runner.state().status !== "idle"))
      throw new HostError(
        "worktree-busy",
        "An agent is working in this worktree. Stop it, then try again.",
        409,
      );
    await removeWorktree(path, signal);
    for (const runner of agents) ownedSessions.end(runner);
    await forgetCheckouts(new Set([path]));
    await registry.refreshOwner(path, signal);
  };
  // GitHub pull requests that open as workspaces. A job saves its review and
  // starts its agent through this host's own API.
  const pullJobs = new PullJobs({
    repositories: () => registry.snapshot(),
    refresh: (path) => registry.refreshOwner(path),
    gh: options.gh ?? { command: "gh", args: [] },
    worktrees: join(options.stateDir ?? temporaryState!, "worktrees"),
    remember: rememberPull,
    async api<T>(path: string, body?: unknown) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          apiErrorMessage(data) ?? `The host refused the request (${response.status}).`,
        );
      return data as T;
    },
  });
  const pullStreams = new Set<ServerResponse>();
  const pullInbox = new PullInboxReader({
    repositories: () => registry.snapshot(),
    gh: options.gh ?? { command: "gh", args: [] },
    // As Open in reads a host's kind: Settings' choice, else its answer.
    isGitHub: async (name) =>
      name === "github.com" ||
      (await hostKind(
        name,
        openInSettings((await settingsFile.snapshot()).settings),
        openInIsGitHub,
      )) === "github",
    file: join(options.stateDir ?? temporaryState!, "pull-requests.json"),
  });
  const initThreads = async () => {
    // An older Med's tabs move to the thread store on the first start;
    // history prunes in the background and daily.
    await threads.start(async () => {
      await migrateTabs({
        tabsFile: join(options.stateDir ?? temporaryState!, "tabs.json"),
        store,
        savedReviews,
      });
    });
  };
  if (repository.git !== false) {
    await registry.register(repository.path);
    if (options.repos?.length) {
      const failed = (await registry.registerMany(options.repos)).find((entry) => !entry.ok);
      if (failed) throw failed.error;
    }
  }
  // Attach registered sources, threads, sessions, and the Superagent checkout
  // concurrently with listening so control-plane routes respond immediately
  // while repository/thread routes transparently await completion.
  const attachReady: Promise<void> = (async () => {
    await Promise.all([
      deferStartup ? initEnvironment().then(() => (closing ? undefined : initQueued())) : undefined,
      deferStartup ? initThreads() : undefined,
      options.service?.attach(registry),
      existsSync(join(superagentPath, ".git"))
        ? registry.register(superagentPath).catch(() => {})
        : undefined,
    ]);
    if (!closing) {
      if (deferStartup) releaseClosedTabs();
      if (options.basePull) basePulls.start();
    }
  })();
  // Prevent unhandled rejection if the server stops before any API request awaits attachReady.
  attachReady.catch(() => {});
  if (!deferStartup) {
    await initThreads();
    releaseClosedTabs();
  }
  const publish = (event: ChangeEvent) => {
    const frame = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const [stream, path] of streams) {
      if (path !== event.repo) continue;
      if (stream.writableLength > 256 * 1024) {
        stream.destroy();
        streams.delete(stream);
      } else stream.write(frame);
    }
  };
  // Notify every active stream belonging to a repository family when Git refs/branches/worktrees change.
  const publishFamilyGitChange = (repo: string) => {
    const owner = registry.owner(repo);
    const familyPaths = owner
      ? new Set([owner.path, ...owner.worktrees.map((tree) => tree.path)])
      : new Set([repo]);
    for (const peer of familyPaths) {
      if (peer !== repo) revisions.changed(peer);
      publish({
        type: "changed",
        repo: peer,
        revision: revisions.revision(peer),
        gitChanged: true,
      });
    }
  };
  const observe = (repo: string, live = false) => {
    if (closing) return;
    if (watchers.has(repo) && watcherModes.get(repo) === live) {
      const current = watchers.get(repo)!;
      watchers.delete(repo);
      watchers.set(repo, current);
      return;
    }
    let evicted: Promise<void> | undefined;
    // One watcher for each checkout of the tabs that stay loaded (16): a
    // watcher that stops costs its cached answers and a new start.
    if (!watchers.has(repo) && watchers.size >= 16) {
      const pinned = new Set(streams.values());
      const oldest = [...watchers.keys()].find((path) => !pinned.has(path));
      if (!oldest)
        throw new HostError(
          "too-many-watchers",
          "Sixteen working folders are in use. Close another viewer before opening this source.",
          503,
        );
      const stop = watchers.get(oldest)!;
      watchers.delete(oldest);
      watcherModes.delete(oldest);
      browseLiveSources.delete(oldest);
      evicted = retireWatcher(stop);
    }
    const previous = watchers.get(repo);
    // Until the new watcher is ready, a change can go unseen.
    revisions.watching(repo, false);
    const promise: Promise<() => Promise<void>> = (async () => {
      await evicted;
      if (previous) {
        try {
          await (
            await previous
          )();
        } catch {
          /* Replace a failed watcher. */
        }
      }
      const stop = await watchRepository(
        repo,
        {
          change(gitChanged = true) {
            if (!registry.owner(repo)) return;
            registry.refreshSearch(repo);
            if (gitChanged) {
              void registry
                .refreshOwner(repo)
                .catch(() => {})
                .finally(() => publishFamilyGitChange(repo));
            } else {
              publish({
                type: "changed",
                repo,
                revision: revisions.revision(repo),
                gitChanged: false,
              });
            }
          },
          hint: () => revisions.changed(repo),
          ready() {
            if (!live || watchers.get(repo) !== promise) return;
            revisions.watching(repo, true);
            options.watch?.onReady?.(repo);
          },
          // A window that shows the checkout has its event stream open.
          shown: () => [...streams.values()].includes(repo),
        },
        live,
        options.watch,
      );
      return async () => {
        revisions.watching(repo, false);
        await stop();
      };
    })();
    watchers.set(repo, promise);
    watcherModes.set(repo, live);
    promise.catch(() => {
      if (watchers.get(repo) === promise) {
        watchers.delete(repo);
        watcherModes.delete(repo);
      }
    });
  };
  const session = async (repo: string, signal?: AbortSignal): Promise<Session> => {
    if (repository.git === false && !options.service)
      return {
        protocol: 1,
        repository,
        worktrees: [],
        repositories: [],
        ...(options.initialComparison ? { initialComparison: options.initialComparison } : {}),
      };
    // The checkout's own Git state reads while its repository refreshes; a
    // refresh that fails still gives its error first.
    const checkout = registry
      .gitState(repo)
      .then((state) => checkoutInfo.get(repo, state, () => resolveRepository(repo)));
    checkout.catch(() => {});
    await registry.refreshOwner(repo, signal);
    const repositories = registry.snapshot();
    const owner = await registry.require(repo, signal);
    const info = await checkout;
    observe(info.path, watcherModes.get(info.path) ?? true);
    return {
      protocol: 1,
      repository: { ...info, git: true },
      repositoryId: owner.repository.id,
      repositories,
      worktrees: owner.repository.worktrees,
      ...(options.initialComparison && repo === repository.path
        ? { initialComparison: options.initialComparison }
        : {}),
    };
  };

  // Routes with a shared contract: the browser's client reads the same one.
  const routes = routeTable([
    route(commitRoutes.status, async ({ repo }, { requireRepo, signal }) =>
      workingStatus(await requireRepo(repo ?? null), signal),
    ),
    route(commitRoutes.changes, async (input, { requireRepo, signal }) => {
      if (!input.path) throw new HostError("invalid-path", "Choose a changed file.");
      const repo = await requireRepo(input.repo ?? null);
      return workingFileChanges(
        repo,
        { path: input.path, previousPath: input.previousPath },
        signal,
      );
    }),
    route(commitRoutes.stage, async (input, { requireRepo, signal }) => {
      const repo = await requireRepo(input.repo);
      await stagePaths({ ...input, repo }, signal);
      return workingStatus(repo, signal);
    }),
    route(commitRoutes.stageHunk, async (input, { requireRepo, signal }) => {
      const repo = await requireRepo(input.repo);
      await stageHunk({ ...input, repo }, signal);
      return workingStatus(repo, signal);
    }),
    route(commitRoutes.discard, async (input, { requireRepo, signal }) => {
      const repo = await requireRepo(input.repo);
      await discardChanges({ ...input, repo }, signal);
      return workingStatus(repo, signal);
    }),
    route(commitRoutes.commit, async (input, { requireRepo, signal }) =>
      commitStaged({ ...input, repo: await requireRepo(input.repo) }, signal),
    ),
    route(commitRoutes.pushBranch, async (input, { requireRepo, signal }) =>
      pushCurrentBranch({ ...input, repo: await requireRepo(input.repo) }, signal),
    ),
    route(generatedRoutes.provenance, async (input, { requireRepo }) => ({
      files: await sessionEdits.provenance(
        input.sessions,
        await requireRepo(input.repo),
        input.files,
      ),
    })),
    route(generatedRoutes.dependencies, async (input, { signal }) => ({
      packages: await dependencyInfo.lookup(input.packages, signal),
    })),
    // A thread's spend and its session's context (session-usage.ts). An
    // agent that Med runs reports its window and the autocompact it runs
    // with, and starts with Med's variables.
    route(usageRoutes.thread, async ({ id }) => {
      const own = await threadSession(id);
      // ACP announces idle in memory. Usage reads its append-only log, so
      // include the updates the thread has already delivered to the window.
      if (own?.agent === "acp") await ownedSessions.get(own.id)?.log?.pendingWrites();
      return sessionUsage.thread(own ? [own] : [], own?.id, (sessionId) => {
        const runner = ownedSessions.get(sessionId);
        if (!runner) return undefined;
        const { context, preset, autoCompact } = runner.state();
        return {
          ...(context?.total ? { window: context.total } : {}),
          env: startedAgentEnvironment(),
          preset,
          ...(autoCompact ? { autoCompact } : {}),
        };
      });
    }),
    route(usageReportRoutes.report, ({ from, to }) =>
      from <= to ? usageReport.report(from, to) : usageReport.report(to, from),
    ),
    // A Grafana panel for a chart in a reply (grafana.ts).
    route(chartRoutes.grafana, (input, { signal }) => grafana.panel(input, signal)),
    route(chartRoutes.link, (input, { signal }) => chartSources.read(input, signal)),
    route(dashboardRoutes.list, async () => (await getDashboards()).list()),
    route(dashboardRoutes.read, async (input) => (await getDashboards()).read(input.id)),
    route(dashboardRoutes.check, async (input, { signal }) =>
      (await getDashboards()).check(input, signal),
    ),
    // What the reader's window shows on a dashboard, so an agent that the
    // reader asks sees the same page, and changes it.
    route(dashboardRoutes.report, async (input) => {
      if (input.showing || shownDashboard?.id === input.id)
        shownDashboard = { ...input, at: Date.now() };
      return {};
    }),
    route(dashboardRoutes.shown, async () => (shownDashboard ? { shown: shownDashboard } : {})),
    route(dashboardRoutes.show, async ({ thread, ...input }) => {
      const path = dashboardPath(input.id, input.values);
      shownDashboard = { ...input, showing: windows.size > 0, at: Date.now() };
      // A window that shows the agent's thread shows the dashboard beside it.
      const event = { type: "show", path, ...(thread ? { thread } : {}) };
      for (const window of windows) window.write(`event: show\ndata: ${JSON.stringify(event)}\n\n`);
      return { windows: windows.size, path };
    }),
    route(dashboardRoutes.history, async (input) => ({
      entries: await dashboardHistory.list(input.id),
    })),
    route(dashboardRoutes.keep, async (input) => ({
      entries: await dashboardHistory.keep(input.id, input.values, input.by),
    })),
    route(paletteRoutes.list, async () => (await getPalettes()).list()),
    route(paletteRoutes.items, async (input, { signal }) =>
      (await getPalettes()).items(input, signal),
    ),
    route(paletteRoutes.frecency, async () => ({
      entries: await (await getPalettes()).listFrecency(),
    })),
    route(paletteRoutes.visit, async (input) => ({
      entries: await (await getPalettes()).recordVisit(input.paletteId, input.values, input.labels),
    })),
    route(chartRoutes.sites, async () => ({ sites: await grafanaSettings.list() })),
    route(chartRoutes.connect, (input, { signal }) =>
      grafanaSettings.connect(input, (address, token) => grafana.check(address, token, signal)),
    ),
    route(chartRoutes.remove, (input) => grafanaSettings.remove(input.address)),
  ]);
  // The editors on this machine, looked for again after a minute.
  let editorsFound: { at: number; editors: Promise<Editor[]> } | null = null;
  const openInEditors = () => {
    if (options.openIn?.editors) return options.openIn.editors();
    if (!editorsFound || Date.now() - editorsFound.at > 60_000)
      editorsFound = { at: Date.now(), editors: findEditors() };
    return editorsFound.editors;
  };
  const openInIsGitHub = options.openIn?.isGitHub ?? createHostProbe();
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const abort = new AbortController();
    const owners = new Set<string>();
    const ownershipChecks = new Set<() => boolean>();
    activeRequests.set(abort, owners);
    const requireRepo = async (input: string | null) => {
      if (repository.git === false && !options.service) {
        const path = resolve(input ?? repository.path);
        if (path !== repository.path && path !== resolve(options.repo))
          throw new HostError("repository-not-allowed", "Choose the input directory.", 403);
        return repository.path;
      }
      const fallback = registry.owner(repository.path)?.path ?? registry.snapshot()[0]?.path;
      if (!input && !fallback)
        throw new HostError("repository-not-allowed", "Add a repository to continue.", 403);
      const owned = await registry.require(input ?? fallback!, abort.signal);
      owners.add(owned.repository.id);
      ownershipChecks.add(owned.valid);
      return owned.path;
    };
    const requireReview = async (id: string) => {
      await requireRepo(reviews.get(id).response.repo);
      return id;
    };
    const assertRequestAccess = () => {
      abort.signal.throwIfAborted();
      if ([...ownershipChecks].some((valid) => !valid()))
        throw new HostError(
          "repository-not-allowed",
          "This repository was removed during the request.",
          403,
        );
    };
    const captureImages = async (review: Awaited<ReturnType<typeof reviews.load>>) => {
      const images: { path: string; side: "old" | "new"; mime: string; data: string }[] = [];
      let bytes = Buffer.byteLength(review.patch);
      for (const file of review.files) {
        if (mediaType(file.path)?.kind !== "image") continue;
        for (const side of ["old", "new"] as const) {
          if ((side === "old" && file.status === "A") || (side === "new" && file.status === "D"))
            continue;
          try {
            const image = await reviews.image(review.id, file.path, side, abort.signal);
            bytes += image.bytes.length;
            if (bytes > 24 * 1024 * 1024)
              throw new HostError(
                "saved-review-too-large",
                "Captured media exceeds 24 MiB. Narrow this review.",
                413,
              );
            images.push({
              path: file.path,
              side,
              mime: image.mime,
              data: image.bytes.toString("base64"),
            });
          } catch (error) {
            if (
              error instanceof HostError &&
              ["image-unavailable", "unsupported-media"].includes(error.code)
            )
              continue;
            throw error;
          }
        }
      }
      return images;
    };
    const send = (body: unknown) => {
      assertRequestAccess();
      json(response, 200, body);
    };
    request.once("aborted", () => abort.abort());
    response.once("close", () => {
      if (!response.writableEnded) abort.abort();
    });
    void (async () => {
      const host = request.headers.host;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
        throw new HostError("forbidden-host", "The local host header is not valid.", 403);
      const url = new URL(request.url ?? "/", `http://${host}`);
      if (url.pathname.startsWith("/api/")) {
        if (request.headers.origin && request.headers.origin !== `http://${host}`)
          throw new HostError(
            "forbidden-origin",
            "Use the same local origin for API requests.",
            403,
          );
        const bearer = request.headers.authorization?.replace(/^Bearer /, "");
        const cookie = request.headers.cookie
          ?.split(";")
          .map((entry) => entry.trim())
          .find((entry) => entry.startsWith(`med_session_${port}=`))
          ?.slice(`med_session_${port}=`.length);
        const provided = bearer ?? (url.pathname === "/api/auth" ? "" : cookie) ?? "";
        if (!timingSafeEqual(tokenDigest, createHash("sha256").update(provided).digest()))
          throw new HostError("unauthorized", "Open the launch URL with its access token.", 401);
        if (url.pathname === "/api/auth" && request.method === "POST") {
          response.setHeader(
            "Set-Cookie",
            `med_session_${port}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
          );
          send({ authenticated: true });
          return;
        }
        // Control-plane endpoints stay outside both `attachReady` and the
        // `expensiveRequests` gate so status, build checks, stop, and restart
        // remain responsive immediately on boot and under heavy load.
        if (url.pathname === "/api/build" && request.method === "GET") {
          send({
            stale: await codeChanged(),
            entry: await currentWebEntry(),
            restart: options.service?.canRestart ?? false,
            instance,
          });
          return;
        }
        if (
          options.service &&
          request.method === "POST" &&
          (url.pathname === "/api/service/status" ||
            url.pathname === "/api/service/stop" ||
            url.pathname === "/api/service/restart")
        ) {
          const action = url.pathname.slice("/api/service/".length);
          const deferred: (() => void)[] = [];
          const result = await options.service.request(action, await readBody(request), (work) => {
            deferred.push(work);
          });
          if (deferred.length) {
            response.setHeader("connection", "close");
            let ran = false;
            const run = () => {
              if (ran) return;
              ran = true;
              for (const work of deferred) work();
            };
            response.once("finish", () => {
              const sock = response.socket;
              if (sock && !sock.destroyed) sock.once("close", run);
              setTimeout(run, 20).unref();
            });
            setTimeout(run, 50).unref();
          }
          send(action === "restart" ? { ...(result as object), instance } : result);
          return;
        }
        await attachReady;
        if (url.pathname === "/api/live" && request.method === "GET") {
          if (lives.size >= 32)
            throw new HostError("too-many-streams", "Too many live streams are open.", 503);
          const id = randomUUID();
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          });
          const channels = new Map<string, ChannelResponse>();
          lives.set(id, { response, channels });
          response.write(`event: live\ndata: ${JSON.stringify({ id })}\n\n`);
          response.once("close", () => {
            lives.delete(id);
            for (const channel of channels.values()) channel.destroy();
          });
          return;
        }
        const liveRoute = /^\/api\/live\/([A-Za-z0-9-]{1,80})$/.exec(url.pathname);
        if (liveRoute && request.method === "POST") {
          const live = lives.get(liveRoute[1]!);
          if (!live) throw new HostError("live-not-found", "The live stream has closed.", 404);
          const input = liveInputSchema.parse(await readBody(request));
          for (const key of input.close) live.channels.get(key)?.destroy();
          const refuse = (key: string, status: number, code: string, message: string) => ({
            key,
            status,
            body: { error: { code, message } } satisfies ApiError,
          });
          const channels = await Promise.all(
            input.open.map(async ({ key, path }) => {
              if (!LIVE_PATH.test(path))
                return refuse(key, 400, "invalid-channel", "This stream cannot be a channel.");
              if (live.channels.has(key) || live.channels.size >= 32)
                return refuse(key, 409, "channel-unavailable", "Choose another channel key.");
              const channel = new ChannelResponse(key, (text) => {
                if (!live.response.writableEnded) live.response.write(text);
              });
              live.channels.set(key, channel);
              channel.once("close", () => {
                if (live.channels.get(key) === channel) live.channels.delete(key);
              });
              handle(channelRequest(request, path), channel as unknown as ServerResponse);
              await channel.head;
              if (channel.statusCode === 200) return { key, status: 200 };
              live.channels.delete(key);
              let body: unknown = null;
              try {
                body = JSON.parse(channel.body);
              } catch {
                /* The handler sent no JSON body. */
              }
              return { key, status: channel.statusCode, body };
            }),
          );
          send({ channels });
          return;
        }
        if (url.pathname === "/api/events" && request.method === "GET") {
          const eventRepo = await requireRepo(url.searchParams.get("repo"));
          if (streams.size >= 8)
            throw new HostError("too-many-streams", "Too many review event streams are open.", 503);
          if (registry.owner(eventRepo)) observe(eventRepo, watcherModes.get(eventRepo) ?? false);
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          });
          response.write(
            `event: ready\ndata: ${JSON.stringify({ type: "ready", repo: eventRepo, revision: revisions.revision(eventRepo) })}\n\n`,
          );
          streams.set(response, eventRepo);
          response.once("close", () => streams.delete(response));
          return;
        }
        // A thread as text, for another agent: `med thread read` (thread-read.ts).
        const readRoute = /^\/api\/sessions\/([A-Za-z0-9_-]+)\/read$/.exec(url.pathname);
        if (readRoute && request.method === "GET") {
          const threadId = readRoute[1]!;
          const { session, path } = await sessionFile(threadId);
          const last = url.searchParams.get("last");
          const choice = {
            ...(last !== null
              ? { last: z.coerce.number().int().min(1).max(10_000).parse(last) }
              : {}),
            ...(url.searchParams.get("all") === "1" ? { all: true } : {}),
          };
          let read: { events: SessionEvent[]; complete: boolean };
          if (session.agent === "acp" && isDesktopAgy(session.id)) {
            const page = await desktopPage(userHome(), session.id, undefined, !!choice.all);
            read = { events: page.events, complete: page.start === 0 };
          } else if (session.agent === "acp")
            read = { events: await ownedSessions.events(session.id), complete: true };
          else if (!path && session.agent === "codex") {
            const page = await codexHistory.page(session.id, undefined, {
              ...choice,
              signal: abort.signal,
            });
            read = { events: page.events, complete: !page.start };
          } else {
            if (!path)
              throw new HostError(
                "transcript-not-found",
                "The session's transcript is not on this computer.",
                404,
              );
            read = await transcriptEvents(session, path, choice);
          }
          const entry = threads.entry(threadId);
          const text = threadText(
            readTurns(read.events),
            {
              title: entry?.name ?? entry?.title ?? "Thread",
              agent: agentName(session),
              cwd: session.cwd,
              command: `med thread read ${threadId}`,
            },
            choice,
            read.complete,
          );
          send({ text });
          return;
        }
        // Earlier work of a long session: a page before a byte offset, and the
        // index of its prompts. Its transcript's path names it to another agent.
        const sessionPage = /^\/api\/sessions\/([A-Za-z0-9_-]+)\/(page|turns|transcript)$/.exec(
          url.pathname,
        );
        if (sessionPage && request.method === "GET") {
          const { session, path: own } = await sessionFile(sessionPage[1]!);
          if (session.agent === "acp" && isDesktopAgy(session.id) && sessionPage[2] === "page") {
            const before = Number(url.searchParams.get("before"));
            if (!Number.isSafeInteger(before) || before < 0)
              throw new HostError("invalid-offset", "Invalid history offset.", 400);
            send(await desktopPage(userHome(), session.id, before));
            return;
          }
          if (!own && session.agent === "codex" && sessionPage[2] === "page") {
            send(await codexHistory.page(session.id, Number(url.searchParams.get("before"))));
            return;
          }
          // A fork before its first prompt reads the session that it forks.
          const fork =
            !own && sessionPage[2] !== "transcript" ? await forkSource(session) : undefined;
          const path = own || fork?.path;
          if (!path)
            throw new HostError(
              "transcript-not-found",
              "The session's transcript is not on this computer.",
              404,
            );
          if (fork) {
            if (sessionPage[2] === "turns") {
              const turns = await transcriptTurns(fork.session, fork.path);
              send({ turns: turns.filter((turn) => turn.offset < fork.end) });
              return;
            }
            const before = Math.min(Number(url.searchParams.get("before")), fork.end);
            if (!Number.isSafeInteger(before) || before < 0)
              throw new HostError(
                "invalid-offset",
                "Give the byte offset where the page ends.",
                400,
              );
            send(await readTranscriptPage(fork.session, fork.path, before));
            return;
          }
          if (sessionPage[2] === "turns") {
            send({ turns: await transcriptTurns(session, path) });
            return;
          }
          if (sessionPage[2] === "transcript") {
            send({ path });
            return;
          }
          const before = Number(url.searchParams.get("before"));
          if (!Number.isSafeInteger(before) || before < 0)
            throw new HostError("invalid-offset", "Give the byte offset where the page ends.", 400);
          send(await readTranscriptPage(session, path, before));
          return;
        }
        // A thread's agent session: its transcript's updates, then new ones
        // as the agent writes them.
        const sessionRoute = /^\/api\/sessions\/([A-Za-z0-9_-]+)\/events$/.exec(url.pathname);
        if (sessionRoute && request.method === "GET") {
          const { session, path: own } = await sessionFile(sessionRoute[1]!);
          const runner = ownedSessions.get(session.id);
          let path = own;
          let revision = ownedSessions.changedAt(session.id);
          const indexed =
            !path && session.agent === "codex"
              ? await codexHistory.firstPage(session.id).catch((error) => {
                  if (!runner) throw error;
                  return undefined;
                })
              : undefined;
          if (!path && !indexed && session.agent !== "acp" && !runner)
            throw new HostError(
              "transcript-not-found",
              "The session's transcript is not on this computer.",
              404,
            );
          if (sessionStreams.size >= 8)
            throw new HostError("too-many-streams", "Too many session streams are open.", 503);
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          });
          sessionStreams.add(response);
          response.once("close", () => sessionStreams.delete(response));
          const write = (event: string, data: unknown) =>
            response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
          // The first view goes in parts, so no event is larger than the client
          // reads. The reset says how many there are, so the thread takes them
          // in one step.
          const parts = (events: SessionEvent[]) => {
            const result: SessionEvent[][] = [[]];
            let size = 0;
            for (const event of events) {
              const bytes = JSON.stringify(event).length;
              if (size + bytes > SESSION_EVENT_BYTES && result.at(-1)!.length) {
                result.push([]);
                size = 0;
              }
              result.at(-1)!.push(event);
              size += bytes;
            }
            return result;
          };
          if (session.agent === "acp" && isDesktopAgy(session.id)) {
            const page = await desktopPage(userHome(), session.id);
            if (abort.signal.aborted || closing) return;
            const chunks = parts(page.events);
            chunks.forEach((events, index) =>
              write(index ? "updates" : "reset", {
                events,
                idle: true,
                modifiedAt: page.events.at(-1)?.at ?? 0,
                ...(index
                  ? {}
                  : { truncated: page.start > 0, start: page.start, parts: chunks.length }),
              }),
            );
            return;
          }
          if (session.agent === "acp") {
            // Med keeps an ACP session's updates itself.
            const idle = () => runner?.state().status !== "working";
            let revision = 0;
            const reset = async () => {
              const number = ++revision;
              const all = parts(await ownedSessions.displayEvents(session));
              if (abort.signal.aborted || number !== revision || closing) return;
              all.forEach((part, index) =>
                write(index ? "updates" : "reset", {
                  events: part,
                  idle: idle(),
                  modifiedAt: Date.now(),
                  ...(index ? {} : { truncated: false, parts: all.length }),
                }),
              );
            };
            await reset();
            if (abort.signal.aborted || closing) return;
            let working = !idle();
            const unsubscribe = [
              runner?.log?.subscribe((events) =>
                write("updates", { events, idle: idle(), modifiedAt: Date.now() }),
              ),
              runner?.subscribe(() => {
                const finished = working && idle();
                working = !idle();
                write("updates", { events: [], idle: idle(), modifiedAt: Date.now() });
                if (finished && ownedSessions.piSource(session)) void reset().catch(() => {});
              }),
            ];
            response.once("close", () => unsubscribe.forEach((stop) => stop?.()));
            return;
          }
          // A session that Med started writes its transcript with the first
          // turn. Until then, a fork shows the session that it forks, up to
          // the fork's message.
          if (!path) {
            const fork = await forkSource(session).catch(() => undefined);
            const page =
              indexed ?? (fork && (await readTranscriptPage(fork.session, fork.path, fork.end)));
            const all = page ? parts(page.events) : [[]];
            all.forEach((part, index) =>
              write(index ? "updates" : "reset", {
                events: part,
                idle: true,
                modifiedAt: Date.now(),
                ...(index
                  ? {}
                  : {
                      truncated: !!page && page.start > 0,
                      ...(page ? { start: page.start, parts: all.length } : {}),
                    }),
              }),
            );
          }
          // A new session may not have a file until the first prompt.
          // Indexed Codex sessions may never have one. Bound retries and
          // rearm them on runner transitions, never rescan an idle folder.
          let attempts = indexed || !runner ? 0 : 2;
          let working = runner?.state().status === "working";
          while (!path && !abort.signal.aborted && !closing) {
            await new Promise((done) => setTimeout(done, attempts ? 600 : 1000));
            if (abort.signal.aborted || closing) return;
            const changed = ownedSessions.changedAt(session.id);
            const active = ownedSessions.get(session.id)?.state().status === "working";
            if (active !== working || (!active && changed !== revision)) {
              working = active;
              attempts = 2;
            }
            revision = changed;
            if (!attempts) continue;
            attempts--;
            path = await findTranscript(session);
            if (path || active || session.agent !== "codex") continue;
            const fresh = await codexHistory.page(session.id).catch(() => undefined);
            if (!fresh || abort.signal.aborted || closing) continue;
            attempts = 0;
            const all = parts(fresh.events);
            all.forEach((events, i) =>
              write(i ? "updates" : "reset", {
                events,
                idle: true,
                modifiedAt: Date.now(),
                ...(i ? {} : { parts: all.length, truncated: fresh.start > 0, start: fresh.start }),
              }),
            );
          }
          if (!path) return;
          // A thread kept in the browser names the updates it has.
          const feed = url.searchParams.get("feed") ?? "";
          const count = Number(url.searchParams.get("count"));
          const has =
            /^[\w-]{1,64}$/.test(feed) && Number.isSafeInteger(count) && count >= 0
              ? { feed, count }
              : undefined;
          void followTranscript(
            session as Parameters<typeof followTranscript>[0],
            path,
            {
              onFeed: ({ events, ...state }) => {
                const all = parts(events);
                all.forEach((part, index) =>
                  write(
                    index ? "updates" : "reset",
                    index
                      ? { ...state, events: part }
                      : { ...state, events: part, parts: all.length },
                  ),
                );
              },
              onEvents: (events, state) =>
                parts(events).forEach((part) => write("updates", { ...state, events: part })),
            },
            abort.signal,
            has,
          ).catch(() => response.end());
          return;
        }
        // Agent replies to diff and file comments across open threads, for sidebar notifications.
        if (url.pathname === "/api/notifications/comments" && request.method === "GET") {
          const { threads: openThreads } = await threads.list();
          const groups = await Promise.all(
            openThreads.map(async (thread) => {
              const reviews = await threads.reviewsOf(thread.id).catch(() => []);
              const withComments = reviews.filter((review) => review.commentCount > 0);
              const [diffReplies, fileComments] = await Promise.all([
                Promise.all(
                  withComments.map((review) =>
                    savedReviews.answeredComments(review.id).catch(() => []),
                  ),
                ),
                threadComments.list(thread.id).catch(() => []),
              ]);
              const repo = thread.repository?.name;
              const branch = thread.branch;
              const fromDiff = diffReplies.flat().map((entry) => ({
                threadId: thread.id,
                threadTitle: thread.title,
                ...(repo ? { repository: repo } : {}),
                ...(branch ? { branch } : {}),
                commentId: entry.id,
                kind: "diff" as const,
                path: entry.path,
                line: entry.line,
                ...(entry.endLine ? { endLine: entry.endLine } : {}),
                question: entry.question,
                answer: entry.answer,
                answeredBy: entry.answeredBy,
                answeredAt: entry.answeredAt,
                resolved: entry.resolved,
              }));
              const fromFiles = fileComments.flatMap((comment) => {
                const latest = comment.replies.at(-1);
                if (!latest?.author) return [];
                return [
                  {
                    threadId: thread.id,
                    threadTitle: thread.title,
                    ...(repo ? { repository: repo } : {}),
                    ...(branch ? { branch } : {}),
                    commentId: comment.id,
                    kind: "file" as const,
                    path: comment.path,
                    line: comment.line,
                    ...(comment.endLine ? { endLine: comment.endLine } : {}),
                    question: comment.text,
                    answer: latest.text,
                    answeredBy: agentName(latest.author),
                    answeredAt: latest.createdAt,
                    resolved: !!comment.resolved,
                  },
                ];
              });
              return [...fromDiff, ...fromFiles];
            }),
          );
          const replies = groups
            .flat()
            .sort((a, b) => Date.parse(b.answeredAt) - Date.parse(a.answeredAt));
          send({ replies });
          return;
        }
        // The pull requests page: open ones that wait on you, and yours.
        if (url.pathname === "/api/pull-requests" && request.method === "GET") {
          const want = url.searchParams.get("read");
          send(
            await pullInbox.read(
              url.searchParams.get("all") === "1",
              want === "fresh" || want === "new" ? want : "kept",
            ),
          );
          return;
        }
        // A pull request that opens as a workspace, and its progress.
        if (url.pathname === "/api/pulls" && request.method === "POST") {
          const input = pullStartSchema.parse(await readBody(request));
          const address = parsePullUrl(input.url);
          if (!address)
            throw new HostError("invalid-pull-request", "Paste a GitHub pull request link.", 400);
          const agent = input.agent
            ? (await ownedSessions.agents()).find((entry) => entry.id === input.agent)
            : undefined;
          if (input.agent && !agent?.available)
            throw new HostError("agent-not-found", "Med cannot start this agent.", 404);
          // Added to a thread, the review is one more of its session's.
          if (input.thread && agent)
            throw new HostError(
              "invalid-pull-request",
              "A pull request that joins a thread starts no agent of its own.",
              400,
            );
          const session = input.thread ? await requireSession(input.thread) : undefined;
          send(
            pullJobs.start(address, {
              ...(agent && { agent: { id: agent.id, name: agent.name } }),
              ...(session && { thread: { id: sessionKey(session), session } }),
            }),
          );
          return;
        }
        const pullRoute = /^\/api\/pulls\/([A-Za-z0-9-]{1,80})(\/events)?$/.exec(url.pathname);
        if (pullRoute && request.method === "GET") {
          const id = pullRoute[1]!;
          if (!pullJobs.get(id))
            throw new HostError("pull-job-not-found", "Med restarted before this job ended.", 404);
          if (!pullRoute[2]) {
            send(pullJobs.get(id));
            return;
          }
          if (pullStreams.size >= 32)
            throw new HostError("too-many-streams", "Too many pull request streams are open.", 503);
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          });
          pullStreams.add(response);
          const push = () =>
            response.write(`event: state\ndata: ${JSON.stringify(pullJobs.get(id))}\n\n`);
          const unsubscribe = pullJobs.subscribe(id, push);
          response.once("close", () => {
            pullStreams.delete(response);
            unsubscribe();
          });
          push();
          return;
        }
        // The settings file, sent again each time it changes, also when an
        // agent saves it.
        if (url.pathname === "/api/settings" && request.method === "GET") {
          send(await settingsFile.snapshot());
          return;
        }
        if (url.pathname === "/api/settings" && request.method === "PUT") {
          const input = z
            .object({
              key: z.string().regex(SETTING_KEY),
              value: z.union([
                z.string().max(200),
                z.number().finite(),
                z.boolean(),
                z.array(z.string().max(200)).max(50),
                z.record(z.string().max(200), z.string().max(1000)),
                // The key out of the file: its default.
                z.null(),
              ]),
            })
            .parse(await readBody(request));
          send(await settingsFile.set(input.key, input.value));
          return;
        }
        if (url.pathname === "/api/settings/events" && request.method === "GET") {
          if (settingsStreams.size >= 16)
            throw new HostError("too-many-streams", "Too many settings streams are open.", 503);
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          });
          settingsStreams.add(response);
          const push = () =>
            void settingsFile.snapshot().then((snapshot) => {
              if (!response.writableEnded)
                response.write(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
            });
          const unsubscribe = settingsFile.subscribe(push);
          response.once("close", () => {
            settingsStreams.delete(response);
            unsubscribe();
          });
          push();
          return;
        }
        // The tabs, with their agents' states, sent again when one changes;
        // and the registered repositories. A change to the tabs, such as a
        // close in another window, sends the list at once.
        if (url.pathname === "/api/threads/events" && request.method === "GET") {
          if (threadStreams.size >= 8)
            throw new HostError("too-many-streams", "Too many thread streams are open.", 503);
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          });
          threadStreams.add(response);
          const remove = threadFeed.add((text) => {
            if (!abort.signal.aborted) response.write(`event: state\ndata: ${text}\n\n`);
          });
          response.once("close", () => {
            threadStreams.delete(response);
            remove();
          });
          return;
        }
        // Shows or hides the sessions that Med finds, or one of them.
        if (url.pathname === "/api/found" && request.method === "POST") {
          send(await found.update(foundUpdateSchema.parse(await readBody(request))));
          return;
        }
        // Claude Code, Codex and Pi sessions of any age: by words, or the ones
        // that an ID or a transcript path names (`med thread find`).
        if (url.pathname === "/api/sessions/find" && request.method === "POST") {
          const input = sessionFindSchema.parse(await readBody(request));
          const limit = input.limit ?? 20;
          const palette = input.interactive
            ? {
                desktopOnly: input.desktopOnly,
                project: found.projectNames(),
                exclude: threads.superagent(),
              }
            : undefined;
          const result =
            input.session !== undefined
              ? { sessions: (await sessionSearch.lookup(input.session)).slice(0, limit) }
              : palette && input.stage && input.stage !== "full"
                ? await sessionSearch.progress(
                    input.text ?? "",
                    limit,
                    palette,
                    input.stage,
                    found.recentSessions,
                  )
                : { sessions: await sessionSearch.find(input.text ?? "", limit, palette) };
          send({ ...result, sessions: await sessionEntries(result.sessions) });
          return;
        }
        if (url.pathname === "/api/agents" && request.method === "GET") {
          send({ agents: await ownedSessions.agents() });
          return;
        }
        // The models and efforts for a new session of an agent.
        const agentChoices = /^\/api\/agents\/([a-z0-9-]{1,40})\/choices$/.exec(url.pathname);
        if (agentChoices && request.method === "GET") {
          send(await ownedSessions.choices(agentChoices[1]!));
          return;
        }
        // An agent that Med starts on a review, such as a pull request's, in
        // its checkout: the review becomes the new session's.
        const reviewStart = /^\/api\/reviews\/(r_[a-f0-9]{24})\/start$/.exec(url.pathname);
        if (reviewStart && request.method === "POST") {
          const reviewId = reviewStart[1]!;
          const input = ownedStartSchema.parse(await readBody(request));
          const review = await savedReviews.get(reviewId);
          const checkout = reviewCheckout(review);
          const entry =
            checkout && registry.snapshot().find((item) => item.id === checkout.repositoryId);
          if (!checkout || !entry)
            throw new HostError(
              "repository-unavailable",
              `Register the repository for ${checkout?.repo ?? "this review"} to start an agent there.`,
              409,
            );
          // The agent works in the reviewed checkout, such as a pull request's
          // worktree, while that checkout stays.
          const cwd = await requireRepo(checkout.repo).catch(() => requireRepo(entry.path));
          assertRequestAccess();
          const runner = await ownedSessions.start(input.preset, cwd, {
            key: review.key ?? threadSlug(review.title),
            ...(input.choices ? { choices: input.choices } : {}),
          });
          const thread = await threads.keep(runner.session, { title: review.title });
          await savedReviews.details(reviewId, { session: runner.session }, assertRequestAccess);
          // The review's tab gives way to its session's.
          await threads.close(reviewId).catch(() => {});
          send({ thread, state: runner.state() });
          return;
        }
        // A session that Med runs: its state, its updates, and the reader's
        // actions on it. Fork in Med forks a session that another process
        // has open into one that Med runs, which takes the thread's place.
        const ownedRoute =
          /^\/api\/sessions\/([A-Za-z0-9_-]+)\/(owned|owned\/events|continue)$/.exec(url.pathname);
        if (ownedRoute) {
          const [, threadId, kind] = ownedRoute;
          const session = await requireSession(threadId!);
          if (kind === "continue" && request.method === "POST") {
            if (session.agent !== "claude")
              throw new HostError("session-not-found", "Med continues Claude sessions only.", 404);
            const current = ownedSessions.get(session.id);
            if (current && !current.dormant() && current.state().status !== "exited")
              throw new HostError(
                "session-owned",
                "Med runs this session already. Send your message here.",
                409,
              );
            assertRequestAccess();
            const runner = await ownedSessions.fork(session, { key: await threadKey(threadId!) });
            const thread = await threads.handOver(session, runner.session);
            // The messages that waited for the other process start the fork.
            await inbox.deliverPending(
              threadId!,
              session.id,
              (body) => runner.prompt(body),
              runner.session,
            );
            // The thread's messages go with it.
            await inbox.move(threadId!, thread);
            send({ thread, state: runner.state() });
            return;
          }
          const runner = ownedSessions.get(session.id);
          if (!runner)
            throw new HostError("session-not-owned", "Med does not run this session.", 404);
          const events = kind === "owned/events";
          if (events && request.method === "GET") {
            if (ownedStreams.size >= 16)
              throw new HostError("too-many-streams", "Too many session streams are open.", 503);
            response.writeHead(200, {
              "content-type": "text/event-stream",
              "cache-control": "no-store",
              connection: "keep-alive",
              "x-accel-buffering": "no",
            });
            ownedStreams.add(response);
            // The agents keep working as the host closes. The page keeps their
            // last state, so its message box stays open while Med restarts.
            let last: ReturnType<typeof runner.state> | undefined;
            const onlyStreamingChanged = (
              before: ReturnType<typeof runner.state>,
              after: ReturnType<typeof runner.state>,
            ) =>
              before.sessionId === after.sessionId &&
              before.preset === after.preset &&
              before.name === after.name &&
              before.status === after.status &&
              before.settings === after.settings &&
              before.commands === after.commands &&
              before.permission === after.permission &&
              before.context === after.context &&
              before.turns === after.turns &&
              before.images === after.images &&
              before.capabilities === after.capabilities &&
              before.error === after.error &&
              before.halt === after.halt;
            const push = () => {
              if (closing) return;
              const next = runner.state();
              if (last && onlyStreamingChanged(last, next)) {
                const prev = last.streaming;
                const curr = next.streaming;
                if (prev && curr && prev.id === curr.id && curr.text.startsWith(prev.text)) {
                  response.write(
                    `event: streaming\ndata: ${JSON.stringify({
                      id: curr.id,
                      from: prev.text.length,
                      delta: curr.text.slice(prev.text.length),
                      ...(curr.ended ? { ended: true } : {}),
                      ...(next.updatedAt !== undefined ? { updatedAt: next.updatedAt } : {}),
                    })}\n\n`,
                  );
                } else {
                  response.write(
                    `event: streaming\ndata: ${JSON.stringify({
                      streaming: curr ?? null,
                      ...(next.updatedAt !== undefined ? { updatedAt: next.updatedAt } : {}),
                    })}\n\n`,
                  );
                }
                last = next;
                return;
              }
              last = next;
              response.write(`event: state\ndata: ${JSON.stringify(next)}\n\n`);
            };
            const unsubscribe = runner.subscribe(push);
            response.once("close", () => {
              ownedStreams.delete(response);
              unsubscribe();
            });
            push();
            return;
          }
          if (!events && request.method === "GET") {
            send(runner.state());
            return;
          }
          if (!events && request.method === "POST") {
            const action = ownedActionSchema.parse(await readBody(request, MAX_PROMPT_BODY));
            assertRequestAccess();
            if (action.action === "prompt") await runner.prompt(action.text);
            else if (action.action === "permission") {
              const { id, option, ...reply } = action;
              runner.answer(id, option, reply);
            } else if (action.action === "interrupt") runner.interrupt();
            else if (action.action === "setting") await runner.set(action.id, action.value);
            else if (action.action === "restart") await runner.restart();
            else if (action.action === "continue") await runner.prompt(CONTINUE_TURN);
            else if (action.action === "dismiss") runner.dismiss();
            else ownedSessions.end(runner);
            send(runner.state());
            return;
          }
          throw new HostError("method-not-allowed", "This session action is not supported.", 405);
        }
        // Messages from a thread to its agent session, and the agent's
        // answers to comments.
        const agentRoute =
          /^\/api\/sessions\/([A-Za-z0-9_-]+)\/agent(?:\/(messages|events|take|send-now|delete-comments))?$/.exec(
            url.pathname,
          );
        if (agentRoute) {
          const rawThreadId = agentRoute[1]!;
          // Canonicalize aliased session keys (e.g. `pi-<pi-uuid>` -> `acp-<med-uuid>`)
          // once for every agent inbox route (GET, SSE, messages, take, send-now, delete-comments).
          const canonicalOwned = REVIEW_ID.test(rawThreadId)
            ? undefined
            : ownedSessions.sessionOfThreadId(rawThreadId);
          const threadId = canonicalOwned ? sessionKey(canonicalOwned) : rawThreadId;
          const action = agentRoute[2];
          const inboxState = () => threadInbox(threadId);
          if (!action && request.method === "GET" && url.searchParams.has("presence")) {
            const session = await requireSession(threadId);
            send(await sessionPlaces([session], 0));
            return;
          }
          if (!action && request.method === "GET") {
            send(await inboxState());
            return;
          }
          if (action === "events" && request.method === "GET") {
            if (inboxStreams.size >= 16)
              throw new HostError(
                "too-many-streams",
                "Too many agent inbox streams are open.",
                503,
              );
            response.writeHead(200, {
              "content-type": "text/event-stream",
              "cache-control": "no-store",
              connection: "keep-alive",
              "x-accel-buffering": "no",
            });
            inboxStreams.add(response);
            let queued = false;
            const push = () => {
              if (queued) return;
              queued = true;
              setTimeout(() => {
                queued = false;
                void inboxState()
                  .then((state) =>
                    response.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`),
                  )
                  .catch(() => {});
              }, 50);
            };
            const unsubscribe = inbox.subscribe(threadId, push);
            response.once("close", () => {
              inboxStreams.delete(response);
              unsubscribe();
            });
            push();
            return;
          }
          if (action === "messages" && request.method === "POST") {
            const input = agentMessageInputSchema.parse(
              await readBody(request, MAX_AGENT_MESSAGE_BODY),
            );
            const session = await requireSession(threadId);
            if (session.agent === "acp" && isDesktopAgy(session.id))
              throw new HostError(
                "session-read-only",
                "Continue this conversation in Antigravity Desktop.",
                409,
              );
            // The page sends a message again when it lost Med's answer, or
            // after a reload, with the same ID: Med sends it once.
            const message = await inbox.once(threadId, input.id, async () => {
              const parts: string[] = [];
              if (input.text.trim()) parts.push(input.text.trim());
              // One read gives the agent's text, the thread's copy of each
              // comment, and the version that the message holds, so an edit
              // after it stays a draft.
              const feedback = input.noteIds.length
                ? await threadFeedback(threadId, new Set(input.noteIds))
                : undefined;
              // The text ends with how to answer a comment in its thread.
              if (feedback?.count) parts.push(feedback.text);
              const included = input.noteIds.flatMap((id) => {
                const thread = feedback?.threads.get(id);
                return thread ? [[id, thread] as const] : [];
              });
              const comments = included.map(([, thread]) => thread.comment);
              const noteVersions = Object.fromEntries(
                included.map(([id, thread]) => [id, thread.version]),
              );
              for (const attachment of input.attachments)
                parts.push(`## ${attachment.label}\n\n${attachment.text}`);
              const runner = ownedSessions.get(session.id);
              const live = runner && runner.state().status !== "exited" ? runner : undefined;
              // Med sends only to a session that it runs, or resumes because no
              // other process has it open. One that Claude Code in a terminal,
              // the Claude app, or Codex Desktop has open is the reader's to
              // see: Fork in Med forks it into one that Med runs.
              let resume = false;
              if ((!live || live.dormant()) && session.agent === "claude" && (!runner || live)) {
                if (await ownedSessions.runsElsewhere(session.id))
                  throw new HostError(
                    "session-elsewhere",
                    "Claude Code has this session open in another app, so Med can't send to it. Continue it in Med, or copy the comments.",
                    409,
                  );
                resume = !live;
              } else if (session.agent === "codex" && !live && !runner) {
                if (await ownedSessions.lockedElsewhere("codex", session.id))
                  throw new HostError(
                    "session-elsewhere",
                    "Codex has this thread open in another app, so Med can't send to it. Continue it in Med, or copy the comments.",
                    409,
                  );
                if (
                  !(await ownedSessions.agents()).some(
                    (agent) => agent.kind === "codex" && agent.available,
                  )
                )
                  throw new HostError(
                    "codex-not-found",
                    "Med could not find the codex command. Install Codex, or set MED_CODEX_PATH.",
                    409,
                  );
                // Med resumes the thread through Codex's app-server and runs it
                // from then on.
                resume = true;
              } else if (session.agent === "pi" && !live && !runner) {
                if (
                  !(await ownedSessions.agents()).some(
                    (agent) => agent.kind === "pi" && agent.available,
                  )
                )
                  throw new HostError(
                    "pi-not-found",
                    "Med could not find the pi command. Install Pi to continue this session.",
                    409,
                  );
                resume = true;
              }
              // A session that stopped in Med takes no message, as one that no
              // agent of Med's can resume.
              if (!resume && !live)
                throw new HostError(
                  "session-stopped",
                  "This session stopped, so Med can't send to it. Start a new session, or copy the comments.",
                  409,
                );
              // The agent that Med runs works: the message waits for its next
              // step (queued-messages.ts), and the user can take it back.
              const queue = !resume && live?.state().status === "working";
              // An agent that Med runs and that takes images gets them in the
              // prompt, as Claude Code does. Any other agent, or a queued
              // message, gets the paths of saved copies.
              const native =
                !queue && (resume || (live && live.state().images)) ? input.images : [];
              const imagePaths =
                input.images.length && !native.length
                  ? await saveImages(imageDirectory, input.images)
                  : [];
              if (imagePaths.length) parts.push(imagesText(imagePaths));
              if (!parts.length && !native.length)
                throw new HostError(
                  "empty-message",
                  "Write a message or choose comments to send.",
                  400,
                );
              // A session that Med runs takes the message as its next prompt.
              const target = resume
                ? await ownedSessions.resume(session, { key: await threadKey(threadId) })
                : live;
              const message = await inbox.send(
                threadId,
                session,
                {
                  ...(input.id ? { id: input.id } : {}),
                  text: input.text.trim(),
                  noteIds: input.noteIds,
                  comments,
                  noteVersions,
                  attachmentCount: input.attachments.length,
                  ...(input.images.length ? { imageCount: input.images.length } : {}),
                  ...(imagePaths[0] ? { imageFile: basename(imagePaths[0]) } : {}),
                },
                parts.join("\n\n"),
                queue
                  ? { queued: true, afterTurn: !!input.afterTurn }
                  : target
                    ? { deliver: (body) => target.prompt(body, native) }
                    : {},
              );
              if (queue && message.delivery === "pending")
                queuedMessages.watch(threadId, session.id);
              return message;
            });
            send({ message, state: await inboxState() });
            return;
          }
          // Takes back a queued message that the agent has not had, to edit
          // or to drop.
          if (action === "take" && request.method === "POST") {
            const input = z
              .object({ id: z.string().min(1).max(128) })
              .parse(await readBody(request));
            const message = await inbox.takeBack(threadId, input.id);
            send({ message, state: await inboxState() });
            return;
          }
          // Send now on a queued message: the agent takes it at its next
          // step, not at its turn's end (queued-messages.ts).
          if (action === "send-now" && request.method === "POST") {
            const input = z
              .object({ id: z.string().min(1).max(128) })
              .parse(await readBody(request));
            const message = (await inbox.messages(threadId)).find(
              (entry) => entry.id === input.id && entry.queued && entry.delivery === "pending",
            );
            if (!message)
              throw new HostError("message-gone", "The agent has this message already.", 409);
            if (!(await queuedMessages.sendNow(threadId, message.sessionId, input.id)))
              throw new HostError(
                "steer-unsupported",
                "This agent takes the message when its turn ends.",
                409,
              );
            send({ state: await inboxState() });
            return;
          }
          // Deletes comments from the message box, as from the review or the
          // file that holds them, with their replies.
          if (action === "delete-comments" && request.method === "POST") {
            const input = z
              .object({ ids: z.array(z.string().min(1).max(128)).min(1).max(500) })
              .parse(await readBody(request));
            assertRequestAccess();
            const ids = new Set(input.ids);
            for (const review of await threads.reviewsOf(threadId))
              await savedReviews.removeComments(review.id, ids, assertRequestAccess);
            await threadComments.removeComments(threadId, ids);
            inbox.touch(threadId);
            send({ state: await inboxState() });
            return;
          }
          throw new HostError("method-not-allowed", "This agent action is not supported.", 405);
        }
        // A thread's comments on lines of files (`gc` in a file).
        const fileCommentsRoute = /^\/api\/threads\/([A-Za-z0-9_-]+)\/file-comments$/.exec(
          url.pathname,
        );
        if (fileCommentsRoute) {
          const threadId = threadIdSchema.parse(fileCommentsRoute[1]);
          if (request.method === "GET") {
            send({ comments: await threadComments.list(threadId) });
            return;
          }
          if (request.method === "POST") {
            const mutation = fileCommentMutationSchema.parse(await readBody(request));
            assertRequestAccess();
            send({ comments: await threadComments.mutate(threadId, mutation) });
            return;
          }
        }
        if (url.pathname === "/api/windows" && request.method === "GET") {
          if (windows.size >= 16)
            throw new HostError("too-many-windows", "Too many Med windows are open.", 503);
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          });
          response.write(`event: ready\ndata: ${JSON.stringify({ type: "ready" })}\n\n`);
          windows.add(response);
          response.once("close", () => windows.delete(response));
          return;
        }
        // Lightweight window broadcast: stays outside the `expensiveRequests` gate
        // so busy diff/capture work never returns 503 and causes `med review` to
        // spawn a redundant browser tab.
        if (url.pathname === "/api/windows/review" && request.method === "POST") {
          const input = z
            .object({
              id: z.string().regex(/^[A-Za-z0-9_-]+$/),
              open: z.boolean().default(false),
              // A new iteration of a review the windows may already have.
              updated: z.boolean().default(false),
            })
            .parse(await readBody(request));
          // A review's ID, or a thread's (`med thread adopt --open`).
          const bundle = REVIEW_ID.test(input.id) ? await savedReviews.get(input.id) : undefined;
          const resolvedByAlias = bundle
            ? ((await threads.threadOf(bundle.id)) ?? threadOfReview(bundle))
            : (() => {
                const owned = ownedSessions.sessionOfThreadId(input.id);
                return owned ? sessionKey(owned) : input.id;
              })();
          const thread = resolvedByAlias;
          const title = bundle?.title ?? (await threads.open(thread)).title;
          const event = {
            type: "review",
            ...(bundle && { id: bundle.id }),
            thread,
            title,
            open: input.open,
            updated: input.updated,
          };
          for (const window of windows)
            window.write(`event: review\ndata: ${JSON.stringify(event)}\n\n`);
          send({ windows: windows.size, shortLinks: true });
          return;
        }
        const stream = request.headers["x-med-latest"];
        const latest = typeof stream === "string" && /^[\w:-]{1,100}$/.test(stream) ? stream : "";
        if (latest) latestRequests.get(latest)?.();
        // A chart's read waits in its own queue (a chart source runs four
        // commands at a time) or on the network, so a dashboard of many
        // charts is never turned away.
        const chartRead =
          url.pathname === chartRoutes.link.path || url.pathname === chartRoutes.grafana.path;
        if (!chartRead && expensiveRequests >= 8)
          throw new HostError("busy", "The host is processing other requests. Retry shortly.", 503);
        if (!chartRead) expensiveRequests++;
        let held = !chartRead;
        const release = () => {
          if (held) expensiveRequests--;
          held = false;
        };
        const replace = () => {
          abort.abort();
          release();
        };
        if (latest) latestRequests.set(latest, replace);
        try {
          const routed = routes.find(request.method, url.pathname);
          if (routed) {
            send(
              await routed(url, (limit) => readBody(request, limit), {
                signal: abort.signal,
                requireRepo,
              }),
            );
            return;
          }
          if (
            options.service &&
            url.pathname.startsWith("/api/service/") &&
            request.method === "POST"
          ) {
            const action = url.pathname.slice("/api/service/".length);
            const result = await options.service.request(action, await readBody(request));
            if (action === "read") {
              const file = result as { path: string; vault: { id: string; path: string } };
              send({ ...(await localFiles.open(file.path, abort.signal)), vault: file.vault });
            } else send(result);
            return;
          }
          if (options.service && url.pathname === "/api/vault/image" && request.method === "GET") {
            const image = await options.service.image(
              z.string().min(1).parse(url.searchParams.get("document")),
              z.string().min(1).parse(url.searchParams.get("href")),
              url.searchParams.get("syntax") === "markdown" ? "markdown" : "wiki",
            );
            response.writeHead(200, {
              "Content-Type": image.mime,
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; sandbox",
            });
            response.end(image.bytes);
            return;
          }
          const notifyReviewUpdated = (bundle: { id: string }) => {
            const event = { type: "review-updated", id: bundle.id };
            for (const window of windows)
              window.write(`event: review-updated\ndata: ${JSON.stringify(event)}\n\n`);
          };
          // A comparison of a saved review, with its sources and images.
          const captureTarget = async (
            target: SavedReviewCreate["targets"][number],
          ): Promise<CapturedReviewTarget> => {
            const repo = await requireRepo(target.repo);
            const owner = await registry.require(repo, abort.signal);
            const info = await resolveRepository(repo, abort.signal);
            // Files that the hand-off names as generated (docs/GENERATED.md).
            const review = declareGenerated(
              await reviews.load({ repo, comparison: target.comparison }, abort.signal),
              target.generated,
            );
            if (review.files.length > 500)
              throw new HostError(
                "saved-review-too-large",
                "Narrow this review to at most 500 changed files per target.",
                413,
              );
            const sources = [];
            const images = await captureImages(review);
            let sourceBytes =
              Buffer.byteLength(review.patch) +
              images.reduce((sum, image) => sum + Buffer.byteLength(image.data, "base64"), 0);
            for (const file of review.files) {
              if (mediaType(file.path)?.kind === "image") continue;
              if (file.binary || file.tooLarge) continue;
              try {
                const source = await reviews.sources(review.id, file.path, abort.signal);
                sourceBytes += Buffer.byteLength(source.old) + Buffer.byteLength(source.new);
                if (sourceBytes > 24 * 1024 * 1024)
                  throw new HostError(
                    "saved-review-too-large",
                    "Narrow this review; captured source exceeds 24 MiB per target.",
                    413,
                  );
                sources.push(source);
              } catch (error) {
                if (
                  error instanceof HostError &&
                  ["unsupported-source", "source-unavailable", "binary-source"].includes(error.code)
                )
                  continue;
                throw error;
              }
            }
            const branch = info.branch === "Detached HEAD" ? null : info.branch;
            // A range keeps its commits, so the Guide can show them one by one,
            // and its endpoints' names, so the review's row can say them.
            const [commits, names] =
              review.comparison.kind === "range"
                ? await Promise.all([
                    loadRangeCommits(repo, review.base, review.head, abort.signal),
                    endpointNames(repo, review.comparison, review, branch, abort.signal),
                  ])
                : [];
            abort.signal.throwIfAborted();
            if (!owner.valid())
              throw new HostError(
                "repository-not-allowed",
                "The repository was removed during capture.",
                403,
              );
            return {
              repositoryId: owner.repository.id,
              repo,
              branch,
              review,
              sources,
              images,
              ...(commits ? { commits } : {}),
              ...(names ? { names } : {}),
            };
          };
          if (url.pathname === "/api/reviews" && request.method === "POST") {
            if (repository.git === false && !options.service)
              throw new HostError(
                "git-required",
                "Start med with Git repositories to create a review.",
                422,
              );
            const parsedInput = savedReviewCreateSchema.parse(
              await readBody(request, MAX_GUIDE_BODY * 2),
            );
            const { callerKey, callerThreadId, noSession, ...input } = parsedInput;
            // Attach to the calling Med-owned session cleanly unless explicitly opted out:
            // 1. `callerThreadId` (`MED_THREAD_ID`, e.g. `acp-<uuid>`) uniquely identifies
            //    the calling runner even when multiple threads share a slug or Pi has an
            //    inner session ID.
            // 2. `callerKey` (`MED_THREAD_SLUG` / `MED_THREAD_KEY`) keeps the review in
            //    the calling thread even when the agent passed a custom `--key`.
            // 3. Otherwise, canonicalize detected sessions (CLAUDE_CODE_SESSION_ID,
            //    CODEX_THREAD_ID, PI_SESSION_ID) through `ownedSessions` if owned.
            // 4. Fallback: match `input.key` against owned sessions.
            if (noSession) {
              delete input.session;
            } else {
              const ownedByThread = callerThreadId
                ? ownedSessions.sessionOfThreadId(callerThreadId)
                : undefined;
              const ownedByCaller =
                ownedByThread ?? (callerKey ? ownedSessions.sessionOfKey(callerKey) : undefined);
              if (
                ownedByCaller &&
                (!input.session ||
                  ownedByCaller.agent === "acp" ||
                  ownedByCaller.id === input.session.id)
              ) {
                input.session = ownedByCaller;
              } else if (input.session) {
                input.session =
                  ownedSessions.sessionOfAgentId(input.session.agent, input.session.id) ??
                  input.session;
              } else if (input.key) {
                input.session = ownedSessions.sessionOfKey(input.key);
              }
              if (!input.session) delete input.session;
            }
            let review = await savedReviews.create(input, captureTarget, assertRequestAccess);
            // Heal a pre-existing review whose stored session was a non-canonical
            // alias (e.g. `pi:<pi-uuid>`) of this canonical `acp:<med-uuid>` session.
            if (
              review.session &&
              input.session &&
              sessionKey(review.session) !== sessionKey(input.session) &&
              ownedSessions.sessionOfAgentId(review.session.agent, review.session.id)?.id ===
                input.session.id
            ) {
              review = await savedReviews.details(review.id, { session: input.session });
            }
            // A hand-off opens its thread as a tab, also a new version of an archived one.
            await threads.handedOff(review);
            send(review);
            return;
          }
          // A new Review version of a thread: what its agent shows now
          // (`med thread show`, `med review update --paths`).
          const version = /^\/api\/reviews\/(r_[a-f0-9]{24})\/versions$/.exec(url.pathname);
          if (version && request.method === "POST") {
            const body = savedReviewCreateSchema
              .omit({ title: true })
              .parse(await readBody(request, MAX_GUIDE_BODY * 2));
            const review = await savedReviews.addVersion(
              version[1]!,
              body,
              captureTarget,
              assertRequestAccess,
            );
            // As a hand-off does, a new version opens an archived thread as a tab.
            await threads.handedOff(review);
            notifyReviewUpdated(review);
            send(review);
            return;
          }
          // Fork in Med: an agy conversation becomes a thread whose agent
          // Med runs, from its history. agy has one writer: while another
          // process has it open, a message says to end it there first.
          const continueAgy = async (input: SessionAdopt): Promise<SessionAdopted> => {
            const id = input.session;
            if (!ownedSessions.agy)
              throw new HostError("agent-unavailable", "Antigravity is off in Med.", 404);
            if (!/^[A-Za-z0-9_-]{1,128}$/.test(id))
              throw new HostError("session-not-found", "Choose an agy conversation ID.", 400);
            const named = threads.sessionLookup()(sessionKey({ agent: "acp", id }));
            if (named) {
              const thread = await threads.open(named.id);
              return { id: thread.id, title: thread.title, created: false };
            }
            const agent = (await ownedSessions.agents()).find(
              (entry) => entry.kind === "agy" && entry.available,
            );
            if (!agent) throw new HostError("agent-unavailable", "agy is not installed here.", 409);
            const place = input.repo ? await found.locate(input.repo) : undefined;
            if (!input.repo || !place?.checkout)
              throw new HostError(
                "session-checkout",
                `The conversation's folder${input.repo ? ` ${input.repo}` : ""} is not in a registered repository. Run ${medCommand({ port, stateDir: options.stateDir }, "add", "<repository>")} first.`,
                409,
              );
            const title = input.title ?? "Antigravity conversation";
            const key = `${threadSlug(title)}-${id.slice(0, 8)}`;
            assertRequestAccess();
            const runner = await ownedSessions.start(agent.id, input.repo, {
              key,
              conversation: id,
            });
            const thread = await threads.keep(runner.session, { title });
            return { id: thread, title, created: true };
          };
          // `med thread adopt`: a Claude Code, Codex or Pi session of any age
          // becomes a saved thread, as Keep in Med makes one. A session that
          // a thread names already gives that thread, back from history as a tab.
          if (url.pathname === "/api/sessions/adopt" && request.method === "POST") {
            const input = sessionAdoptSchema.parse(await readBody(request));
            if (input.agent === "agy" && isDesktopAgy(input.session))
              throw new HostError(
                "session-read-only",
                "Open this history from Resume thread.",
                409,
              );
            if (input.agent === "agy") {
              send(await continueAgy(input));
              return;
            }
            const matches = await sessionSearch.lookup(input.session);
            if (matches.length !== 1)
              throw new HostError(
                matches.length ? "session-ambiguous" : "session-not-found",
                matches.length
                  ? `${JSON.stringify(input.session)} names ${matches.length} sessions. Give a full session ID or a transcript path.`
                  : `No Claude Code, Codex, Pi or Antigravity session matches ${JSON.stringify(input.session)}.`,
                matches.length ? 409 : 404,
              );
            const info = matches[0]!;
            if (info.agent === "agy" && isDesktopAgy(info.id)) {
              if (!info.cwd || !(await found.locate(info.cwd))?.checkout)
                throw new HostError(
                  "session-checkout",
                  "Register the original Antigravity project first.",
                  409,
                );
              const key = discoveryKey(info);
              const known = store.known(key);
              if (!(await desktopPage(userHome(), info.id)).events.length)
                throw new HostError(
                  "session-not-found",
                  "Antigravity Desktop history is unavailable.",
                  404,
                );
              assertRequestAccess();
              await threads.keep(
                { agent: "acp", id: info.id, cwd: info.cwd, name: "Antigravity Desktop" },
                { title: input.title ?? info.title },
              );
              const thread = await threads.open(key);
              send({
                id: thread.id,
                title: thread.title,
                created: !known,
              } satisfies SessionAdopted);
              return;
            }
            if (info.agent === "agy") {
              send(
                await continueAgy({
                  agent: "agy",
                  session: info.id,
                  repo: info.cwd,
                  title: input.title ?? info.title,
                }),
              );
              return;
            }
            // A stale index entry must not leave an empty permanent tab.
            if (info.agent === "codex" && !info.path) await codexHistory.verify(info.id);
            const [entry] = await sessionEntries([info]);
            const key = entry?.thread?.id ?? discoveryKey(info);
            const known = store.known(key);
            // A session works wherever it goes: it needs no checkout to be
            // kept, and its Changes follow the folder it works in.
            const cwd = info.cwd ?? input.repo ?? homedir();
            const title = input.title ?? info.title.slice(0, 200);
            // An ACP session can have its own transcript ID. Do not keep
            // a second tab under that alias.
            if (key === discoveryKey(info))
              await threads.keep({ agent: info.agent, id: info.id, cwd }, { title });
            if (input.title) await threads.rename(key, input.title);
            const thread = await threads.open(key);
            send({
              id: thread.id,
              title: thread.title,
              created: !known,
              session: entry!,
            } satisfies SessionAdopted);
            return;
          }
          // Fork from here: a new thread on the session's checkout, whose
          // Claude Code session starts from this one's history up to a reply.
          // The thread it forks stays as it is.
          const forkRoute = /^\/api\/sessions\/([A-Za-z0-9_-]+)\/fork$/.exec(url.pathname);
          if (forkRoute && request.method === "POST") {
            const input = sessionForkSchema.parse(await readBody(request));
            const original = await requireSession(forkRoute[1]!);
            const session = ownedSessions.piSource(original) ?? original;
            if (session.agent === "acp" || (session.agent !== "claude" && !input.at))
              throw new HostError(
                "fork-unsupported",
                "Choose a saved prompt or completed reply to fork.",
                409,
              );
            const entry = threads.entry(forkRoute[1]!);
            const title = (
              input.title ?? `${entry?.name ?? entry?.title ?? "Agent session"} (fork)`
            ).slice(0, 120);
            const key = `${threadSlug(title)}-${randomUUID().slice(0, 4)}`;
            assertRequestAccess();
            const { runner, draft } =
              session.agent === "pi"
                ? await ownedSessions.editPi(session, input.at!, key)
                : {
                    runner:
                      session.agent === "codex"
                        ? await ownedSessions.resume(
                            { ...session, id: await codexHistory.fork(session.id, input.at!) },
                            { key },
                          )
                        : await ownedSessions.fork(session, { key, at: input.at }),
                    draft: undefined,
                  };
            // A new thread: it opens as a tab.
            const thread = await threads.keep(runner.session, { title });
            await threads.rename(thread, title);
            send({ id: thread, title, draft } satisfies SessionForked);
            return;
          }
          // The Superagent's thread: made, with its folder and session, the
          // first time; opened as a tab after that.
          if (url.pathname === "/api/superagent" && request.method === "POST") {
            const input = z
              .object({ preset: z.string().min(1).max(200).default("claude") })
              .parse(await readBody(request));
            const known = threads.superagent();
            if (known) {
              await registry.register(superagentPath, abort.signal).catch(() => {});
              await threads.open(known).catch(() => {});
              send({ thread: known, created: false });
              return;
            }
            assertRequestAccess();
            await prepareSuperagentFolder(superagentPath);
            const cwd = await realpath(superagentPath);
            superagentReal = cwd;
            await registry.register(cwd, abort.signal);
            const runner = await ownedSessions.start(input.preset, cwd, {
              key: SUPERAGENT_KEY,
              choices: { ...SUPERAGENT_CHOICES },
            });
            const brief = superagentBrief();
            // An ordinary session, which the sidebar shows at its top.
            const thread = await threads.keep(runner.session, {
              title: SUPERAGENT_TITLE,
              prompt: brief,
              superagent: true,
            });
            await threads.rename(thread, SUPERAGENT_TITLE);
            await runner.prompt(brief);
            send({ thread, created: true });
            return;
          }
          // A new thread: a branch in a new worktree (or the checkout itself),
          // and an agent that starts on the task there. It has no review
          // until the agent hands one off.
          if (url.pathname === "/api/threads" && request.method === "POST") {
            const input = threadStartSchema.parse(await readBody(request, MAX_AGENT_MESSAGE_BODY));
            const entry = registry.snapshot().find((item) => item.id === input.repositoryId);
            if (!entry)
              throw new HostError("repository-not-found", "Add this repository to Med first.", 404);
            const title = input.title ?? threadTitle(input.prompt);
            const slug = threadSlug(title);
            let cwd = await requireRepo(entry.path);
            let key = `${slug}-${randomUUID().slice(0, 4)}`;
            let prompt = input.prompt;
            if (input.worktree) {
              const git = (args: string[]) =>
                runProcess("git", args, { cwd: entry.path, timeoutMs: 120_000 });
              const folder = join(
                options.stateDir ?? temporaryState!,
                "worktrees",
                `${entry.name}-${entry.id.slice(0, 8)}`,
              );
              await mkdir(folder, { recursive: true });
              const base = await realpath(folder);
              const branches = new Set(
                (await git(["branch", "--format=%(refname:short)"])).stdout.toString().split("\n"),
              );
              let name = slug;
              for (let n = 2; branches.has(name) || existsSync(join(base, name)); n++)
                name = `${slug}-${n}`;
              assertRequestAccess();
              await git(["worktree", "add", "-b", name, join(base, name)]);
              await registry.refreshOwner(entry.path);
              publishFamilyGitChange(entry.path);
              const checkout = cwd;
              cwd = await requireRepo(join(base, name));
              key = name;
              prompt = intoWorktree(prompt, [entry.path, checkout], cwd);
            }
            assertRequestAccess();
            const runner = await ownedSessions.start(input.preset, cwd, {
              key,
              ...(input.choices ? { choices: input.choices } : {}),
            });
            const thread = await threads.keep(runner.session, { prompt, title });
            // As with a message: an agent that takes images gets them in the
            // prompt; any other gets the paths of saved copies.
            const native = runner.state().images ? input.images : [];
            const saved =
              input.images.length && !native.length
                ? imagesText(await saveImages(imageDirectory, input.images))
                : "";
            await runner.prompt([prompt, saved].filter(Boolean).join("\n\n"), native);
            send({ thread });
            return;
          }
          const browsingNotes =
            /^\/api\/reviews\/([^/]+)\/browsing\/([a-f0-9]{64})\/(notes|place)$/.exec(url.pathname);
          if (browsingNotes) {
            const [, id, reviewId, browsingAction] = browsingNotes;
            const bundle = await savedReviews.get(id!);
            const target = bundle.targets.find((item) => item.commentReviewId === reviewId);
            if (target) {
              const family = registry.snapshot().find((item) => item.id === target.repositoryId);
              if (!family)
                throw new HostError(
                  "repository-unavailable",
                  "Register the repository to open these comments.",
                  409,
                );
              const repo = await requireRepo(family.path);
              if (
                (await registry.require(repo, abort.signal)).repository.id !== target.repositoryId
              )
                throw new HostError(
                  "repository-changed",
                  "This comment belongs to another repository.",
                  409,
                );
            } else {
              await requireReview(reviewId!);
            }
            // A commit of the Review's range (`?target=`): the target's comments
            // show on the commit's lines too (SavedReviewStore.lens).
            const lensTarget = url.searchParams.get("target");
            const commitLens = async (): Promise<CommitLens> => {
              const parsePatchFiles = await loadPatchParser();
              const stored = reviews.get(reviewId!).response;
              let parsed: Map<string, FileDiffMetadata> | undefined;
              const fileOf = (path: string) => {
                parsed ??= new Map(
                  parsePatchFiles(stored.patch, { throwOnError: true })
                    .flatMap((patch) => patch.files)
                    .map((file) => {
                      const named = normalizeDiffMetadataPaths(file);
                      return [named.name, named] as const;
                    }),
                );
                return parsed.get(path);
              };
              return {
                reviewId: reviewId!,
                files: stored.files,
                source: (path) =>
                  reviews.sources(reviewId!, path, abort.signal).catch(() => undefined),
                shown: (path, side, line, end) =>
                  !!fileOf(path)?.hunks.some((hunk) => {
                    const start = side === "old" ? hunk.deletionStart : hunk.additionStart;
                    const count = side === "old" ? hunk.deletionCount : hunk.additionCount;
                    return start <= end && start + count > line;
                  }),
              };
            };
            const commentCapture = async () => {
              const review = reviews.get(await requireReview(reviewId!)).response;
              if (review.comparison.kind === "files" || review.comparison.kind === "patch")
                throw new HostError(
                  "git-required",
                  "Saved comments require a Git comparison.",
                  422,
                );
              if (review.files.length > 500)
                throw new HostError(
                  "saved-review-too-large",
                  "Narrow this comparison to at most 500 changed files.",
                  413,
                );
              const owner = await registry.require(review.repo, abort.signal);
              const info = await resolveRepository(review.repo, abort.signal);
              const sources = [];
              const images = await captureImages(review);
              let bytes =
                Buffer.byteLength(review.patch) +
                images.reduce((sum, image) => sum + Buffer.byteLength(image.data, "base64"), 0);
              for (const file of review.files) {
                if (mediaType(file.path)?.kind === "image") continue;
                if (file.binary || file.tooLarge) continue;
                let source;
                try {
                  source = await reviews.sources(reviewId!, file.path, abort.signal);
                } catch (error) {
                  if (
                    error instanceof HostError &&
                    ["unsupported-source", "source-unavailable", "binary-source"].includes(
                      error.code,
                    )
                  )
                    continue;
                  throw error;
                }
                bytes += Buffer.byteLength(source.old) + Buffer.byteLength(source.new);
                if (bytes > 24 * 1024 * 1024)
                  throw new HostError(
                    "saved-review-too-large",
                    "Comment context exceeds 24 MiB. Narrow this comparison.",
                    413,
                  );
                sources.push(source);
              }
              const branch = info.branch === "Detached HEAD" ? null : info.branch;
              const names = await endpointNames(
                review.repo,
                review.comparison,
                review,
                branch,
                abort.signal,
              );
              assertRequestAccess();
              return {
                repositoryId: owner.repository.id,
                repo: review.repo,
                branch,
                review,
                sources,
                images,
                ...(names ? { names } : {}),
              };
            };
            if (browsingAction === "place") {
              if (request.method !== "POST" || !lensTarget)
                throw new HostError("method-not-allowed", "Use POST with a target.", 405);
              const input = z
                .object({
                  lines: z
                    .array(
                      z.object({
                        path: z.string().min(1),
                        side: z.enum(["old", "new"]),
                        line: z.number().int().positive(),
                        endLine: z.number().int().positive().optional(),
                      }),
                    )
                    .max(500),
                })
                .parse(await readBody(request));
              send({
                lines: await savedReviews.lensPlace(
                  id!,
                  lensTarget,
                  await commitLens(),
                  input.lines,
                ),
              });
              return;
            }
            if (request.method === "GET") {
              if (lensTarget) {
                send(await savedReviews.lensNotes(id!, lensTarget, await commitLens()));
                return;
              }
              const state = target
                ? await savedReviews.notes(id!, target.id)
                : { reviewId: reviewId!, revision: 0, notes: [] };
              send({ ...state, reviewId });
              return;
            }
            if (request.method !== "POST")
              throw new HostError("method-not-allowed", "Use GET or POST for comments.", 405);
            const input = notesRequestSchema.parse(await readBody(request));
            if (input.reviewId !== reviewId)
              throw new HostError("invalid-note", "The comment comparison does not match.", 409);
            if (lensTarget) {
              send(
                await savedReviews.lensMutate(
                  id!,
                  lensTarget,
                  await commitLens(),
                  input.expectedRevision,
                  input.mutation,
                  assertRequestAccess,
                  commentCapture,
                ),
              );
              void touchReview(id!);
              return;
            }
            const state = await savedReviews.mutate(
              id!,
              target?.id ?? reviewId!,
              input.expectedRevision,
              input.mutation,
              assertRequestAccess,
              target ? undefined : commentCapture,
            );
            send({ ...state, reviewId });
            void touchReview(id!);
            return;
          }
          // `med reply <id>`: the reviews with a comment whose ID starts so.
          if (url.pathname === "/api/base-pulls") {
            if (request.method === "POST") send({ pulls: await basePulls.run() });
            else send({ pulls: [...basePulls.last.values()] });
            return;
          }
          // `med reply`: the agent answers a comment in its thread, on a
          // review's change or on a file. Med finds the comment by its ID's
          // start; `key` names the review when two comments share one.
          const commentRoute = /^\/api\/comments\/([0-9a-fA-F-]{6,36})\/reply$/.exec(url.pathname);
          if (commentRoute && request.method === "POST") {
            const input = z
              .object({
                text: z.string().min(1).max(16384),
                key: z.string().min(1).max(200).optional(),
                session: z
                  .object({
                    agent: z.enum(["claude", "codex", "pi", "acp"]),
                    id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
                  })
                  .optional(),
                /** A comment on a file is done (`med reply --resolve`). */
                resolve: z.boolean().optional(),
              })
              .parse(await readBody(request));
            const prefix = commentRoute[1]!.toLowerCase();
            const keyed = input.key
              ? REVIEW_ID.test(input.key)
                ? input.key
                : (await savedReviews.byKey(input.key)).id
              : undefined;
            const reviews = keyed ? [keyed] : await savedReviews.reviewsWithComment(prefix);
            const onFiles = keyed ? [] : await threadComments.threadsWith(prefix);
            if (!reviews.length && !onFiles.length)
              throw new HostError(
                "note-not-found",
                `No thread in Med has a comment with ID ${prefix}.`,
                404,
              );
            if (reviews.length + onFiles.length > 1) {
              const names = await Promise.all(
                reviews.map(async (id) => `"${(await savedReviews.get(id)).title}" (--key ${id})`),
              );
              throw new HostError(
                "comment-ambiguous",
                `Comments in ${reviews.length + onFiles.length} places have an ID that starts with ${prefix}${names.length ? `: ${names.join(", ")}` : ""}. Give more of the ID${names.length ? ", or add --key with the review's ID" : ""}.`,
                409,
              );
            }
            const thread = reviews[0] ? await threads.threadOf(reviews[0]) : onFiles[0]!;
            const own = thread ? await threadSession(thread).catch(() => undefined) : undefined;
            const author = input.session
              ? {
                  agent: input.session.agent,
                  ...(own?.id === input.session.id && own.name ? { name: own.name } : {}),
                  sessionId: input.session.id,
                }
              : own
                ? { agent: own.agent, ...(own.name ? { name: own.name } : {}), sessionId: own.id }
                : { agent: "acp" as const };
            if (reviews[0]) {
              const note = await savedReviews.reply(
                reviews[0],
                prefix,
                input.text,
                author,
                undefined,
                { resolve: input.resolve },
              );
              // Open pages read the comments again.
              void touchReview(reviews[0]);
              send({ note });
            } else {
              const note = await threadComments.reply(onFiles[0]!, prefix, input.text, author, {
                resolve: input.resolve,
              });
              send({ note });
            }
            return;
          }
          if (url.pathname === "/api/reviews/by-key" && request.method === "POST") {
            const { key } = z.object({ key: reviewKeySchema }).parse(await readBody(request));
            send(await savedReviews.byKey(key));
            return;
          }
          // The thread of a review key (`MED_THREAD_KEY`): its review's, or,
          // before a hand-off, the session's that Med runs with the key.
          if (url.pathname === "/api/threads/by-key" && request.method === "POST") {
            const { key } = z.object({ key: reviewKeySchema }).parse(await readBody(request));
            const review = await savedReviews.byKey(key).catch(() => undefined);
            const running = ownedSessions.sessionOfKey(key);
            const thread = review
              ? ((await threads.threadOf(review.id)) ?? threadOfReview(review))
              : running && sessionKey(running);
            if (!thread)
              throw new HostError("thread-not-found", `Med has no thread with key ${key}.`, 404);
            send({ thread });
            return;
          }
          const savedRoute =
            /^\/api\/reviews\/([^/]+)(?:\/targets\/([^/]+)\/(review|source|notes|drift)|\/(feedback|clear|guide|refresh|details|pull-request|pull-request-live|pull-request-log|pull-request-image|codex-reviews|since|read|file))?$/.exec(
              url.pathname,
            );
          if (savedRoute) {
            const [, id, targetId, targetAction, action] = savedRoute;
            const bundle = await savedReviews.get(id!);
            // Saved data does not grant access to an unregistered repository family.
            const relevant = targetId
              ? bundle.targets.filter((target) => target.id === targetId)
              : !action && request.method === "GET"
                ? []
                : bundle.targets;
            if (targetId && !relevant.length)
              throw new HostError("target-not-found", "This review target does not exist.", 404);
            for (const target of relevant) {
              const entry = registry.snapshot().find((entry) => entry.id === target.repositoryId);
              if (!entry)
                throw new HostError(
                  "repository-unavailable",
                  `Register the repository for ${target.repo} to open this saved review.`,
                  409,
                );
              const available = await requireRepo(entry.path);
              const owner = await registry.require(available, abort.signal);
              if (owner.repository.id !== target.repositoryId)
                throw new HostError(
                  "repository-changed",
                  "This saved review belongs to another repository.",
                  409,
                );
            }
            // `since`: only what changed since that version (sinceView).
            const sinceParam = url.searchParams.get("since");
            const since =
              sinceParam === null
                ? undefined
                : z.coerce.number().int().positive().parse(sinceParam);
            const sinceView =
              since && targetId ? () => savedReviews.sinceView(id!, targetId, since) : undefined;
            // In it, comments are the target's on new lines: old lines are another version's text.
            const sinceNotes = async (state: NoteState) =>
              sinceView
                ? {
                    ...state,
                    reviewId: (await sinceView()).review.id,
                    notes: state.notes.filter((note) => note.side === "new"),
                  }
                : state;
            if (request.method === "GET") {
              if (targetAction === "review" && sinceView) send((await sinceView()).review);
              else if (targetAction === "review") {
                // A saved target never changes: the browser keeps its diff and
                // asks again with this tag, as when a thread is read ahead again.
                const tag = `"${id}.${targetId}"`;
                const headers = { etag: tag, "cache-control": "private, no-cache" };
                if (request.headers["if-none-match"] === tag) {
                  assertRequestAccess();
                  response.writeHead(304, headers);
                  response.end();
                  return;
                }
                const body = JSON.stringify(await savedReviews.review(id!, targetId!));
                assertRequestAccess();
                response.writeHead(200, {
                  ...headers,
                  "content-type": "application/json; charset=utf-8",
                  "x-content-type-options": "nosniff",
                });
                response.end(body);
              } else if (targetAction === "source" && sinceView) {
                const path = url.searchParams.get("path") ?? "";
                const source = (await sinceView()).sources.find((entry) => entry.path === path);
                if (!source)
                  throw new HostError(
                    "saved-source-unavailable",
                    "Full text was not captured for this file. The saved patch remains available.",
                    422,
                  );
                send(source);
              } else if (targetAction === "source")
                send(await savedReviews.source(id!, targetId!, url.searchParams.get("path") ?? ""));
              else if (targetAction === "notes")
                send(await sinceNotes(await savedReviews.notes(id!, targetId!)));
              else if (targetAction === "drift") {
                // Whether captured working changes still match their checkout.
                const target = relevant[0]!;
                if (!target.captured) send({ changed: false });
                else {
                  // Later edits to its files send change events, as for a working review.
                  observe(target.repo, true);
                  // The answer stays while the watcher sees no edit and Git is the same.
                  const files = revisions.token(target.repo);
                  const state = files && (await registry.gitState(target.repo));
                  const changed = await driftCache.get(
                    `${id}\n${targetId}\n${bundle.revision}`,
                    state && `${files}\n${state}`,
                    async () => {
                      const [saved, live] = await Promise.all([
                        savedReviews.review(id!, targetId!),
                        reviews.load({ repo: target.repo, comparison: target.comparison }),
                      ]);
                      return captureChanged(saved, live);
                    },
                  );
                  send({ changed });
                }
              } else if (action === "file") {
                // The review as one Markdown file, written when it is first
                // asked for and again for a new version (review-files.ts).
                const target = reviewFileTarget(bundle);
                if (!target)
                  throw new HostError(
                    "review-file-missing",
                    "This review has no comparison to show.",
                    404,
                  );
                const state = await reviewFiles.ensure(id!, async (before) => {
                  if (reviewFileIsCurrent(bundle, before)) return undefined;
                  const [review, notes] = await Promise.all([
                    savedReviews.review(id!, target.id),
                    savedReviews.notes(id!, target.id),
                  ]);
                  return reviewFileText(bundle, review, notes.notes, before);
                });
                // A window that has this text asks often: it gets no text again.
                send(
                  url.searchParams.get("known") === state.hash
                    ? { same: true, hash: state.hash }
                    : { ...state, target: target.id, version: reviewVersion(bundle) },
                );
              } else if (action === "since") {
                const version = Number(url.searchParams.get("version")) || undefined;
                send({ since: (await savedReviews.since(id!, version)) ?? null });
              } else if (action === "feedback") {
                const { threads: _threads, ...feedback } = await savedReviews.feedback(id!);
                // Copy comments copies what a message to the thread's agent
                // takes: its reviews' comments and its comments on files.
                const thread = await threadFeedback(threadOfReview(bundle));
                send({ ...feedback, text: thread.text });
              } else if (action === "pull-request") {
                if (!bundle.pullRequestUrl)
                  throw new HostError("no-pull-request", "This review has no pull request.", 404);
                const comments = await loadPullRequestComments(
                  bundle.pullRequestUrl,
                  url.searchParams.get("refresh") === "1",
                );
                rememberPull(bundle.pullRequestUrl, comments.pull?.state);
                send(comments);
              } else if (
                action === "pull-request-live" ||
                action === "pull-request-log" ||
                action === "pull-request-image"
              ) {
                // The Pull request tab: GitHub's pull request as it is now,
                // a failed job's log, and the description's images.
                if (!bundle.pullRequestUrl)
                  throw new HostError("no-pull-request", "This review has no pull request.", 404);
                if (action === "pull-request-live") {
                  const live = await loadLivePullRequest(
                    bundle.pullRequestUrl,
                    url.searchParams.get("refresh") === "1",
                  );
                  rememberPull(bundle.pullRequestUrl, live.state);
                  send(live);
                } else if (action === "pull-request-log")
                  send(
                    await readCheckLog(
                      bundle.pullRequestUrl,
                      z.coerce
                        .number()
                        .int()
                        .positive()
                        .parse(url.searchParams.get("job") ?? ""),
                    ),
                  );
                else {
                  const image = await loadDescriptionImage(
                    bundle.pullRequestUrl,
                    z.string().min(1).max(4096).parse(url.searchParams.get("src")),
                  );
                  response.writeHead(200, {
                    "Content-Type": image.mime,
                    "Content-Length": image.bytes.length,
                    "Cache-Control": "private, max-age=3600",
                    "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "default-src 'none'; sandbox",
                  });
                  response.end(image.bytes);
                }
              } else if (action === "codex-reviews") {
                // Reviews of a head that the review shows, or run since it was saved.
                const heads = new Set(bundle.targets.map((target) => target.head));
                const runs = await codexReviews.find(
                  [...new Set(bundle.targets.map((target) => target.repo))],
                  Date.parse(bundle.createdAt) - 7 * 24 * 60 * 60 * 1000,
                );
                send({
                  runs: runs
                    .filter(
                      (run) =>
                        (run.commit && heads.has(run.commit)) || run.createdAt >= bundle.createdAt,
                    )
                    .slice(0, 20),
                });
              } else if (!action) send(bundle);
              else
                throw new HostError(
                  "method-not-allowed",
                  "Use POST for this saved review action.",
                  405,
                );
              return;
            }
            if (request.method === "POST" && targetAction === "notes") {
              const input = z
                .object({
                  expectedRevision: z.number().int().nonnegative(),
                  mutation: noteMutationSchema,
                })
                .parse(await readBody(request));
              if (sinceView && input.mutation.type === "add" && input.mutation.note.side === "old")
                throw new HostError(
                  "invalid-note",
                  "Comment on a new line: a removed line here is an earlier version's text.",
                  422,
                );
              assertRequestAccess();
              send(
                await sinceNotes(
                  await savedReviews.mutate(
                    id!,
                    targetId!,
                    input.expectedRevision,
                    input.mutation,
                    assertRequestAccess,
                  ),
                ),
              );
              void touchReview(id!);
              return;
            }
            if (request.method === "POST" && action === "read") {
              const input = z
                .object({ version: z.number().int().positive().optional() })
                .parse(await readBody(request));
              assertRequestAccess();
              send(await savedReviews.markRead(id!, input.version, assertRequestAccess));
              return;
            }
            if (request.method === "POST" && action === "file") {
              const input = z
                .object({ text: z.string().max(MAX_REVIEW_FILE), hash: z.string().max(64) })
                .parse(await readBody(request, MAX_REVIEW_FILE * 2));
              send(await reviewFiles.write(id!, input.text, input.hash, assertRequestAccess));
              return;
            }
            if (request.method === "POST" && action === "guide") {
              const input = z
                .object({ guide: z.unknown() })
                .parse(await readBody(request, MAX_GUIDE_BODY));
              assertRequestAccess();
              const updated = await savedReviews.setGuide(
                id!,
                input.guide ?? null,
                assertRequestAccess,
              );
              notifyReviewUpdated(updated);
              send(updated);
              return;
            }
            // Refresh: the review's comparisons, captured again as a new version.
            if (request.method === "POST" && action === "refresh") {
              assertRequestAccess();
              const updated = await savedReviews.refresh(id!, captureTarget, assertRequestAccess);
              notifyReviewUpdated(updated);
              send(updated);
              return;
            }
            // The reader's pending review on GitHub: a Med comment or a reply
            // goes into it, and the reader submits or discards it.
            if (request.method === "POST" && action === "pull-request") {
              if (!bundle.pullRequestUrl)
                throw new HostError("no-pull-request", "This review has no pull request.", 404);
              const text = z.string().trim().min(1).max(65_536);
              const input = z
                .discriminatedUnion("action", [
                  z.object({ action: z.literal("note"), targetId: z.string(), noteId: z.string() }),
                  z.object({ action: z.literal("reply"), thread: z.number().int(), body: text }),
                  z.object({
                    action: z.literal("submit"),
                    event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
                    body: z.string().max(65_536).optional(),
                  }),
                  z.object({ action: z.literal("discard") }),
                ])
                .parse(await readBody(request));
              let change: PendingReviewChange;
              if (input.action === "note") {
                const target = bundle.targets.find((entry) => entry.id === input.targetId);
                const note = target
                  ? (await savedReviews.notes(id!, target.id)).notes.find(
                      (entry) => entry.id === input.noteId,
                    )
                  : undefined;
                if (!target || !note || note.parentId)
                  throw new HostError("note-not-found", "This review has no such comment.", 404);
                if (target.captured)
                  throw new HostError(
                    "not-pull-request-head",
                    "This comment is on captured working changes, which GitHub does not have.",
                    409,
                  );
                // GitHub reads a removed line against the pull request's own
                // base, which can differ from this version's.
                if (note.side === "old")
                  throw new HostError(
                    "old-side",
                    "Only a comment on the new side can go to GitHub.",
                    409,
                  );
                if (note.resolution && note.resolution !== "active")
                  throw new HostError(
                    "stale-note",
                    "This comment's lines changed since you wrote it, so GitHub would show it on other lines.",
                    409,
                  );
                change = {
                  kind: "comment",
                  commit: target.head,
                  path: note.path,
                  side: note.side,
                  line: note.endLine ?? note.line,
                  ...(note.endLine ? { startLine: note.line } : {}),
                  body: note.text,
                };
              } else if (input.action === "reply")
                change = { kind: "reply", thread: input.thread, body: input.body };
              else if (input.action === "submit")
                change = {
                  kind: "submit",
                  event: input.event,
                  ...(input.body ? { body: input.body } : {}),
                };
              else change = { kind: "discard" };
              assertRequestAccess();
              send(await changePendingReview(bundle.pullRequestUrl, change));
              return;
            }
            if (request.method === "POST" && action === "details") {
              const input = savedReviewDetailsSchema.parse(await readBody(request));
              if (input.session) {
                input.session =
                  ownedSessions.sessionOfAgentId(input.session.agent, input.session.id) ??
                  input.session;
              }
              assertRequestAccess();
              const updated = await savedReviews.details(id!, input, assertRequestAccess);
              if (input.session) await threads.handedOff(updated);
              notifyReviewUpdated(updated);
              send(updated);
              return;
            }
            if (request.method === "POST" && action === "clear") {
              const input = z
                .object({ expectedRevision: z.number().int().nonnegative() })
                .parse(await readBody(request));
              assertRequestAccess();
              send(await savedReviews.clear(id!, input.expectedRevision, assertRequestAccess));
              void touchReview(id!);
              return;
            }
            throw new HostError(
              "method-not-allowed",
              "This saved review action is not supported.",
              405,
            );
          }
          if (url.pathname === "/api/session" && request.method === "GET") {
            send(await session(await requireRepo(url.searchParams.get("repo")), abort.signal));
            return;
          }
          if (url.pathname === "/api/notes" && request.method === "GET") {
            send(notes.get(await requireReview(url.searchParams.get("reviewId") ?? "")));
            return;
          }
          if (url.pathname === "/api/repositories") {
            if (repository.git === false && !options.service) {
              if (request.method === "GET") {
                send({ repositories: [] });
                return;
              }
              throw new HostError(
                "file-only-session",
                "Open a Git session to manage repositories.",
                422,
              );
            }
            if (request.method === "GET") {
              const repositories = await registry.list(abort.signal);
              send({ repositories: repositories.filter((entry) => !isSuperagentRepo(entry.path)) });
              return;
            }
            if (request.method === "POST") {
              const input = z
                .object({ path: z.string().min(1).max(8192) })
                .parse(await readBody(request));
              if (options.service)
                await options.service.request("add", { path: input.path, kind: "repo" });
              else await registry.register(input.path, abort.signal);
              send({ repositories: registry.snapshot() });
              return;
            }
            if (request.method === "DELETE") {
              const id = url.searchParams.get("id") ?? "";
              const entry = registry.snapshot().find((item) => item.id === id);
              if (options.service && entry) {
                const saved = options.service.sources
                  .list()
                  .find(
                    (source) => source.kind === "repo" && registry.owner(source.path)?.id === id,
                  );
                if (!saved)
                  throw new HostError(
                    "repository-not-found",
                    "This repository is not registered.",
                    404,
                  );
                await options.service.request("remove", { source: saved.id });
                send({ repositories: registry.snapshot() });
              } else send({ repositories: await registry.remove(id) });
              return;
            }
          }
          const videoRoute = /^\/api\/sessions\/([A-Za-z0-9_-]+)\/video$/.exec(url.pathname);
          if (videoRoute && (request.method === "GET" || request.method === "HEAD")) {
            const session = await requireSession(videoRoute[1]!);
            const path = z.string().min(1).max(4096).parse(url.searchParams.get("path"));
            const unavailable = new HostError("unknown-video", "Video preview unavailable.", 404);
            if (!session.cwd || mediaType(path)?.kind !== "video") throw unavailable;
            const desktop = session.agent === "acp" && isDesktopAgy(session.id);
            const checkout = (await found.locate(session.cwd))?.checkout;
            if (!checkout) throw unavailable;
            const project = await requireRepo(checkout.path);
            let root = project,
              file = path;
            if (desktop) {
              const upload = await desktopVideoRoot(userHome(), session.id, path);
              if (!upload) throw unavailable;
              root = upload;
            } else {
              if (session.agent !== "claude" && session.agent !== "codex") throw unavailable;
              file = relative(project, resolve(session.cwd, path));
              if (!file || file.startsWith("../") || isAbsolute(file)) throw unavailable;
            }
            await serveMedia(
              response,
              { kind: "worktree", repo: root },
              file,
              null,
              request.headers.range,
              request.method === "HEAD",
              abort.signal,
              assertRequestAccess,
              true,
            );
            return;
          }
          if (url.pathname === "/api/media" && ["GET", "HEAD"].includes(request.method ?? "")) {
            const path = z.string().min(1).max(4096).parse(url.searchParams.get("path"));
            const raw = JSON.parse(url.searchParams.get("source") ?? "null");
            let source,
              mediaPath = path;
            if (raw?.kind === "local") {
              if (raw.path !== path)
                throw new HostError("invalid-path", "File path does not match.", 400);
              const resolved = await localFiles.mediaSource(path);
              source = resolved.source;
              mediaPath = resolved.path;
            } else {
              source = browseSourceSchema.parse(raw);
              source.repo = await requireRepo(source.repo);
            }
            assertRequestAccess();
            await serveMedia(
              response,
              source,
              mediaPath,
              url.searchParams.get("identity"),
              request.headers.range,
              request.method === "HEAD",
              abort.signal,
              assertRequestAccess,
            );
            return;
          }
          if (url.pathname === "/api/review-image" && request.method === "GET") {
            const path = z.string().min(1).max(4096).parse(url.searchParams.get("path"));
            const side = z.enum(["old", "new"]).parse(url.searchParams.get("side"));
            let image;
            const saved = url.searchParams.get("saved");
            if (saved) {
              const targetId = url.searchParams.get("target") ?? "";
              const savedImage = await savedReviews.image(saved, targetId, path, side);
              const family = registry
                .snapshot()
                .find((item) => item.id === savedImage.repositoryId);
              if (!family)
                throw new HostError(
                  "repository-unavailable",
                  "Register this review's repository to view its images.",
                  409,
                );
              await requireRepo(family.path);
              image = savedImage;
            } else {
              const reviewId = await requireReview(url.searchParams.get("reviewId") ?? "");
              image = await reviews.image(reviewId, path, side, abort.signal);
            }
            assertRequestAccess();
            response.writeHead(200, {
              ...mediaHeaders,
              "Content-Type": image.mime,
              "Content-Length": image.bytes.length,
            });
            response.end(image.bytes);
            return;
          }
          if (url.pathname === "/api/markdown/image" && request.method === "GET") {
            const document = z.string().min(1).max(4096).parse(url.searchParams.get("document"));
            const href = z.string().min(1).max(4096).parse(url.searchParams.get("href"));
            const rawSource = JSON.parse(url.searchParams.get("source") ?? "null");
            let image;
            if (rawSource?.kind === "local") {
              const path = localPathSchema.parse(rawSource.path);
              if (path !== document)
                throw new HostError("invalid-image", "Document path does not match.", 400);
              image = await localFiles.image(path, href, abort.signal);
            } else {
              const source = browseSourceSchema.parse(rawSource);
              source.repo = await requireRepo(source.repo);
              image = await markdownAsset(source, document, href, abort.signal);
            }
            response.writeHead(200, {
              "Content-Type": image.mime,
              "Content-Length": image.bytes.length,
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            });
            response.end(image.bytes);
            return;
          }
          if (url.pathname === "/api/local-files/open" && request.method === "POST") {
            const input = z.object({ path: localPathSchema }).parse(await readBody(request));
            send(await localFiles.open(input.path, abort.signal));
            return;
          }
          if (url.pathname === "/api/local-files/write" && request.method === "POST") {
            const input = z
              .object({
                path: localPathSchema,
                expectedIdentity: z.string().min(1).max(8192),
                text: z.string().max(1024 * 1024),
              })
              .parse(await readBody(request, 8 * 1024 * 1024));
            send(await localFiles.write(input.path, input.expectedIdentity, input.text));
            return;
          }
          if (url.pathname === "/api/browse/changes" && request.method === "POST") {
            const input = fileChangesRequestSchema.parse(await readBody(request));
            input.source.repo = await requireRepo(input.source.repo);
            let comparison;
            if (input.saved) {
              const { id, target } = input.saved;
              const bundle = await savedReviews.get(id);
              const saved = bundle.targets.find((entry) => entry.id === target);
              const owner = await registry.require(input.source.repo, abort.signal);
              if (!saved || saved.repositoryId !== owner.repository.id)
                throw new HostError(
                  "invalid-source",
                  "The saved comparison belongs to another repository.",
                  403,
                );
              comparison = {
                review: await savedReviews.review(id, target),
                source: (path: string) => savedReviews.source(id, target, path),
              };
            } else if (input.reviewId) {
              await requireReview(input.reviewId);
              comparison = {
                review: reviews.get(input.reviewId).response,
                source: (path: string) => reviews.sources(input.reviewId!, path, abort.signal),
              };
            }
            send(
              await fileChanges(input.source, input.path, input.identity, comparison, abort.signal),
            );
            return;
          }
          if (url.pathname === "/api/browse/list" && request.method === "POST") {
            const input = browseListRequestSchema.parse(await readBody(request));
            input.source.repo = await requireRepo(input.source.repo);
            if (input.source.kind === "worktree") {
              browseLiveSources.add(input.source.repo);
              observe(input.source.repo, true);
              // Ignored folders have no file events, so a list with them reads again.
              const files = input.ignored ? undefined : revisions.token(input.source.repo);
              const state = files && (await registry.gitState(input.source.repo));
              const { repo } = input.source;
              const { ignored } = input;
              send(
                await browseCache.get(repo, state && `${files}\n${state}`, () =>
                  listBrowse({ kind: "worktree", repo }, ignored),
                ),
              );
              return;
            }
            send(await listBrowse(input.source, input.ignored, abort.signal));
            return;
          }
          if (url.pathname === "/api/browse/write" && request.method === "POST") {
            const input = browseWriteRequestSchema.parse(await readBody(request, 8 * 1024 * 1024));
            input.source.repo = await requireRepo(input.source.repo);
            send(
              await writeBrowse(
                input.source,
                input.path,
                input.expectedIdentity,
                input.text,
                assertRequestAccess,
              ),
            );
            return;
          }
          if (url.pathname === "/api/browse/read" && request.method === "POST") {
            const input = browseReadRequestSchema.parse(await readBody(request));
            input.source.repo = await requireRepo(input.source.repo);
            if (input.source.kind === "worktree") {
              browseLiveSources.add(input.source.repo);
              observe(input.source.repo, true);
            }
            send(await readBrowse(input.source, input.path, abort.signal));
            return;
          }
          if (url.pathname === "/api/browse/symbols" && request.method === "POST") {
            const input = symbolSearchRequestSchema.parse(await readBody(request));
            input.source.repo = await requireRepo(input.source.repo);
            // Symbols in the project of a checkout come from its working
            // files, with their uncommitted changes; a commit, or a checkout
            // too large for Ctags, from the index. A watcher that sees file
            // edits lets the last read answer each key.
            const project = !input.path && input.source.kind === "worktree";
            if (project) {
              browseLiveSources.add(input.source.repo);
              observe(input.source.repo, true);
            }
            send(
              input.path
                ? await symbols.search(input, abort.signal)
                : (project &&
                    (await projectSymbols(input.source.repo, input.query, abort.signal))) ||
                    (await registry.withSearch(input.source.repo, (search) =>
                      search.symbols(input.source, input.query, abort.signal),
                    )),
            );
            return;
          }
          if (url.pathname === "/api/browse/hover" && request.method === "POST") {
            const input = symbolHoverRequestSchema.parse(await readBody(request));
            input.source.repo = await requireRepo(input.source.repo);
            send(await hoverSymbol(input, abort.signal));
            return;
          }
          if (url.pathname === "/api/browse/search" && request.method === "POST") {
            const input = browseSearchRequestSchema.parse(await readBody(request));
            input.source.repo = await requireRepo(input.source.repo);
            send(
              await registry.withSearch(input.source.repo, (search) =>
                search.search(input.source, input.query, abort.signal, input.matchCase),
              ),
            );
            return;
          }
          if (url.pathname === "/api/search/status" && request.method === "GET") {
            const repo = await requireRepo(url.searchParams.get("repo"));
            send(
              repository.git === false && !options.service
                ? { state: "unavailable", message: "This is a file comparison.", branches: [] }
                : await registry.withSearch(repo, (search) => search.status()),
            );
            return;
          }
          if (url.pathname === "/api/browse/blame" && request.method === "POST") {
            const input = browseBlameRequestSchema.parse(await readBody(request));
            input.source.repo = await requireRepo(input.source.repo);
            send(await blameBrowse(input, abort.signal));
            return;
          }
          if (url.pathname === "/api/git/targets" && request.method === "GET") {
            const repo = await requireRepo(url.searchParams.get("repo"));
            send(
              await targetsCache.get(repo, await registry.gitState(repo), () => gitTargets(repo)),
            );
            return;
          }
          if (url.pathname === "/api/git/push" && request.method === "POST") {
            const input = pushRequestSchema.parse(await readBody(request));
            input.repo = await requireRepo(input.repo);
            send(await pushBranch(input, abort.signal));
            return;
          }
          if (url.pathname === "/api/branches" && request.method === "GET") {
            const repo = await requireRepo(url.searchParams.get("repo"));
            if (repository.git === false && !options.service) {
              send([]);
              return;
            }
            await registry.refreshOwner(repo, abort.signal);
            send((await registry.require(repo, abort.signal)).repository.branches);
            return;
          }
          if (url.pathname === "/api/history" && request.method === "GET") {
            if (repository.git === false && !options.service) {
              send({ commits: [], cursor: null, hasMore: false });
              return;
            }
            send(
              await loadHistory(
                await requireRepo(url.searchParams.get("repo")),
                url.searchParams.get("cursor"),
                Number(url.searchParams.get("limit") ?? 50),
                abort.signal,
                url.searchParams.get("ref") ?? undefined,
              ),
            );
            return;
          }
          if (url.pathname === "/api/commit" && request.method === "GET") {
            send(
              await loadCommitDetails(
                await requireRepo(url.searchParams.get("repo")),
                url.searchParams.get("id") ?? "",
                abort.signal,
              ),
            );
            return;
          }
          // A branch's own commits, from its merge base to its head, beside its Changes.
          if (url.pathname === "/api/commits" && request.method === "GET") {
            const range =
              repository.git === false && !options.service
                ? undefined
                : await loadRangeCommits(
                    await requireRepo(url.searchParams.get("repo")),
                    url.searchParams.get("base") ?? "",
                    url.searchParams.get("head") ?? "",
                    abort.signal,
                  );
            send({ commits: range?.list ?? [], more: range?.more ?? false });
            return;
          }
          // Closing a workspace can remove its linked worktree. Git keeps one
          // with changes; an agent that works there keeps it too.
          if (url.pathname === "/api/worktrees/remove" && request.method === "POST") {
            const input = z
              .object({ path: z.string().min(1).max(8192) })
              .parse(await readBody(request));
            await removeLinkedWorktree(input.path, abort.signal);
            send({ removed: true });
            return;
          }
          // Threads: open as a tab, close to history, reorder, and delete.
          if (url.pathname === "/api/threads" && request.method === "GET") {
            send(await threads.list());
            return;
          }
          if (url.pathname === "/api/threads/history" && request.method === "GET") {
            send({ threads: await threads.history() });
            return;
          }
          // The marks that a browser kept of what the reader saw, before
          // the host kept them; once, from each browser.
          if (url.pathname === "/api/threads/seen" && request.method === "POST") {
            await threads.mergeSeen(threadMarksSchema.parse(await readBody(request)).marks);
            send({ ok: true });
            return;
          }
          // `med thread wait`: the tabs once they differ from the list that
          // the caller has, or as they are after a while. The feed reads the
          // tabs for every listener at once, as it does for the windows.
          if (url.pathname === "/api/threads/next" && request.method === "POST") {
            const input = threadNextSchema.parse((await readBody(request).catch(() => ({}))) ?? {});
            // A caller that left while its body was read waits for nothing.
            if (abort.signal.aborted) return;
            if (threadWaits.size >= 16)
              throw new HostError("too-many-waits", "Too many thread waits are open.", 503);
            // A wait is cheap while it waits: it leaves its place among the
            // host's busy requests to the others, and the cap above bounds it.
            release();
            const version = (text: string) => createHash("sha256").update(text).digest("hex");
            // The list's text; undefined when the request ended first.
            let text = await new Promise<string | undefined>((settle) => {
              let last: string | undefined;
              const done = (answer: string | undefined) => {
                clearTimeout(timer);
                remove();
                threadWaits.delete(done);
                abort.signal.removeEventListener("abort", aborted);
                settle(answer);
              };
              const aborted = () => done(undefined);
              // A feed that has read nothing yet leaves an empty answer: the
              // list is read below.
              const timer = setTimeout(() => done(last ?? ""), input.waitMs);
              threadWaits.add(done);
              abort.signal.addEventListener("abort", aborted);
              const remove = threadFeed.add((list) => {
                last = list;
                if (version(list) !== input.version) done(list);
              });
            });
            if (text === undefined || abort.signal.aborted) return;
            text ||= JSON.stringify(await threads.list());
            response.writeHead(200, {
              "content-type": "application/json",
              "cache-control": "no-store",
            });
            response.end(`{"version":${JSON.stringify(version(text))},"list":${text}}`);
            return;
          }
          if (url.pathname === "/api/threads/reopen" && request.method === "POST") {
            const thread = await threads.reopen();
            if (!thread)
              throw new HostError("thread-not-found", "No archived thread to reopen.", 404);
            send({ thread });
            return;
          }
          const threadAction =
            /^\/api\/threads\/([\w-]+)\/(open|close|delete|archive|name|pin|later|seen|base)$/.exec(
              url.pathname,
            );
          if (threadAction && request.method === "POST") {
            const id = threadIdSchema.parse(threadAction[1]);
            const action = threadAction[2];
            const body = await readBody(request).catch(() => ({}));
            if (action === "open") {
              threadOpenSchema.parse(body ?? {});
              send({ thread: await threads.open(id) });
            } else if (action === "close") {
              const input = threadCloseSchema.parse(body ?? {});
              send({ closed: await threads.close(id, input, abort.signal) });
            } else if (action === "delete") {
              await threads.delete(id);
              send({ deleted: true });
            } else if (action === "name") {
              await threads.rename(id, threadNameSchema.parse(body ?? {}).name);
              send({ ok: true });
            } else if (action === "pin") {
              const pin = threadPinSchema.parse(body ?? {});
              await threads.pin(id, pin.pinned, pin.at);
              send({ ok: true });
            } else if (action === "later") {
              const input = threadLaterSchema.parse(body ?? {});
              await threads.later(id, input.later, input.at);
              send({ ok: true });
            } else if (action === "seen") {
              await threads.see(id, threadSeenSchema.parse(body ?? {}).at);
              send({ ok: true });
            } else if (action === "base") {
              // The branch that the thread's Changes start from; null for the base.
              const input = z
                .object({ base: z.string().trim().min(1).max(256).nullable() })
                .parse(body ?? {});
              await threads.setBase(id, input.base ?? undefined);
              send({ ok: true });
            } else {
              // Archive, from before tabs: it closes the thread, or opens it again.
              const input = z
                .object({ archived: z.boolean(), removeWorktree: z.boolean().default(false) })
                .parse(body);
              if (input.archived)
                await threads.close(id, { removeWorktree: input.removeWorktree }, abort.signal);
              else await threads.open(id);
              send({ ok: true });
            }
            return;
          }
          if (url.pathname === "/api/reveal" && request.method === "POST") {
            const input = z
              .object({ repo: z.string().optional(), path: z.string().min(1) })
              .parse(await readBody(request));
            const repo = await requireRepo(input.repo ?? null);
            const target = resolve(repo, input.path);
            const inside = relative(repo, target);
            if (!inside || inside.startsWith("..") || isAbsolute(inside))
              throw new HostError("path-not-allowed", "Choose a file in this repository.", 403);
            if (!(await lstat(target).catch(() => null)))
              throw new HostError("not-found", "This file is not in the working tree.", 404);
            (options.reveal ?? revealInFileManager)(target);
            send({ revealed: true });
            return;
          }
          if (url.pathname === "/api/open-in" && request.method === "GET") {
            const checkout = await requireRepo(url.searchParams.get("repo"));
            const settings = openInSettings((await settingsFile.snapshot()).settings);
            const [editors, links] = await Promise.all([
              openInEditors(),
              openInLinks(checkout, settings, openInIsGitHub),
            ]);
            send({
              editors: listedEditors(editors, settings).map(({ id, name }) => ({ id, name })),
              ...links,
            });
            return;
          }
          // For Settings: the code hosts of the sources' remotes, and every
          // editor found, listed or not.
          if (url.pathname === "/api/open-in/hosts" && request.method === "GET") {
            const checkouts = registry
              .snapshot()
              .filter((entry) => !entry.error)
              .map((entry) => entry.path);
            const [hosts, editors] = await Promise.all([
              codeHosts(checkouts, openInIsGitHub),
              openInEditors(),
            ]);
            send({
              hosts,
              editors: editors.map(({ id, name, usage }) => ({
                id,
                name,
                ...(usage && { usage }),
              })),
            });
            return;
          }
          if (url.pathname === "/api/open-in" && request.method === "POST") {
            const input = z
              .object({
                repo: z.string().optional(),
                path: z.string().min(1),
                line: z.number().int().positive().default(1),
                editor: z.string().min(1),
              })
              .parse(await readBody(request));
            const repo = await requireRepo(input.repo ?? null);
            const target = resolve(repo, input.path);
            const inside = relative(repo, target);
            if (!inside || inside.startsWith("..") || isAbsolute(inside))
              throw new HostError("path-not-allowed", "Choose a file in this repository.", 403);
            if (!(await lstat(target).catch(() => null)))
              throw new HostError("not-found", "This file is not in the working tree.", 404);
            const editor = (await openInEditors()).find((entry) => entry.id === input.editor);
            if (!editor) throw new HostError("not-found", "Med did not find this editor.", 404);
            (options.openIn?.launch ?? launchEditor)(editor, target, input.line);
            send({ opened: true });
            return;
          }
          if (url.pathname === "/api/review" && request.method === "POST") {
            const input = reviewRequestSchema.parse(await readBody(request));
            input.repo = await requireRepo(input.repo);
            if (
              repository.git === false &&
              !options.service &&
              input.comparison.kind !== "patch" &&
              input.comparison.kind !== "files"
            )
              throw new HostError(
                "not-a-git-repository",
                "This directory supports patch and file inputs only.",
                422,
              );
            if (repository.git !== false || options.service)
              observe(
                input.repo,
                browseLiveSources.has(input.repo) ||
                  input.comparison.kind === "working" ||
                  input.comparison.kind === "unstaged",
              );
            // Changes in the checkout's files: the last review serves again
            // while the checkout's token stays the same.
            const live =
              input.comparison.kind === "working" ||
              input.comparison.kind === "unstaged" ||
              input.comparison.kind === "staged";
            // "Only this session's files": the files that the session edited,
            // from its transcript, read again for each load.
            const scoped =
              input.comparison.kind !== "patch" && input.comparison.kind !== "files"
                ? input.comparison
                : undefined;
            if (scoped?.session) {
              const { session, ...comparison } = scoped;
              const edited = await sessionEdits.paths(session, input.repo);
              const listed = comparison.paths && new Set(comparison.paths);
              const paths = (listed ? edited.filter((path) => listed.has(path)) : edited).slice(
                -MAX_COMPARISON_PATHS,
              );
              const scopedRequest = { repo: input.repo, comparison: { ...comparison, paths } };
              const review = await (live
                ? loadLive(scopedRequest, abort.signal)
                : reviews.load(scopedRequest, abort.signal));
              abort.signal.throwIfAborted();
              notes.adopt(review.id);
              send({ ...review, comparison: input.comparison });
              return;
            }
            const review = await (live
              ? loadLive(input, abort.signal)
              : reviews.load(input, abort.signal));
            abort.signal.throwIfAborted();
            notes.adopt(review.id);
            send(review);
            return;
          }
          if (url.pathname === "/api/source" && request.method === "GET") {
            send(
              await reviews.sources(
                await requireReview(url.searchParams.get("reviewId") ?? ""),
                url.searchParams.get("path") ?? "",
                abort.signal,
              ),
            );
            return;
          }
          if (url.pathname === "/api/notes" && request.method === "POST") {
            const input = notesRequestSchema.parse(await readBody(request));
            send(
              await notes.mutate(
                await requireReview(input.reviewId),
                input.expectedRevision,
                input.mutation,
                abort.signal,
              ),
            );
            return;
          }
        } finally {
          release();
          if (latestRequests.get(latest) === replace) latestRequests.delete(latest);
        }
        throw new HostError("not-found", "This API route does not exist.", 404);
      }
      if (request.method !== "GET" && request.method !== "HEAD")
        throw new HostError("method-not-allowed", "Use GET for application files.", 405);
      let path: string;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        throw new HostError("invalid-path", "This URL path is not valid.");
      }
      const appRoute =
        /^\/new(?:\/[a-zA-Z0-9_-]+)?\/?$/.test(path) ||
        path === "/sources" ||
        path === "/settings" ||
        path.startsWith("/settings/") ||
        path === "/sessions" ||
        path === "/elements" ||
        path === "/design" ||
        path === "/v2" ||
        path.startsWith("/v2/") ||
        path.startsWith("/vault/") ||
        path === "/file" ||
        path.startsWith("/file/") ||
        path === "/files" ||
        path === "/search" ||
        path === "/pulls" ||
        path === "/dashboards" ||
        path === "/usage" ||
        path.startsWith("/dashboards/") ||
        path === "/archived" ||
        path === "/history" ||
        path === "/" ||
        reviewAddress(path) !== undefined;
      const file = resolve(webRoot, `.${appRoute ? "/index.html" : path}`);
      const rel = relative(webRoot, file);
      if (rel.startsWith("..") || isAbsolute(rel))
        throw new HostError("invalid-path", "This asset path is not valid.", 403);
      let asset;
      try {
        asset = await readAsset(
          appRoute ? "/index.html" : path,
          file,
          request.headers["accept-encoding"],
          request.method === "HEAD",
        );
      } catch {
        if (appRoute) {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          response.end(
            "<!doctype html><title>Med host</title><p>The review host is ready. Build the web application to serve its interface.</p>",
          );
          return;
        }
        throw new HostError("not-found", "This application asset does not exist.", 404);
      }
      if (!asset) {
        response.writeHead(406, { vary: "Accept-Encoding", "cache-control": "no-store" });
        response.end();
        return;
      }
      response.writeHead(200, {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
        "content-length": asset.length,
        ...(asset.vary ? { vary: "Accept-Encoding" } : {}),
        ...(asset.gzip ? { "content-encoding": "gzip" } : {}),
        // Build assets and fonts keep their content in their names. Browsers
        // revalidate the manifest and icons so an installed app sees updates.
        "cache-control":
          appRoute || path.endsWith(".html")
            ? "no-store"
            : path.startsWith("/assets/") || path.startsWith("/fonts/")
              ? "public, max-age=31536000, immutable"
              : "no-cache",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
      });
      response.end(asset.data);
    })()
      .catch((error: unknown) => {
        // A request that fails because the host closes gets no answer, as
        // after the host has closed; the page asks again when Med is back.
        if (response.headersSent || response.destroyed || closing) {
          response.destroy();
          return;
        }
        const cancelled = error instanceof Error && error.name === "AbortError";
        const status = cancelled
          ? 499
          : error instanceof HostError
            ? error.status
            : error instanceof z.ZodError
              ? 400
              : error instanceof ProcessFailure
                ? error.code === "output-too-large"
                  ? 413
                  : error.code === "cancelled"
                    ? 499
                    : 422
                : 500;
        const code = cancelled
          ? "cancelled"
          : error instanceof HostError || error instanceof ProcessFailure
            ? error.code
            : error instanceof z.ZodError
              ? "invalid-request"
              : "internal-error";
        const message =
          error instanceof Error ? error.message : "The host could not complete the request.";
        json(response, status, { error: { code, message } } satisfies ApiError);
      })
      .finally(() => {
        activeRequests.delete(abort);
      });
  };
  // A page's live stream as a WebSocket: the same events as /api/live sends,
  // without holding one of the browser's six connections to the host.
  const handleUpgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const host = request.headers.host;
    const url = new URL(request.url ?? "/", `http://${host ?? "127.0.0.1"}`);
    const cookie = request.headers.cookie
      ?.split(";")
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith(`med_session_${port}=`))
      ?.slice(`med_session_${port}=`.length);
    const allowed =
      !closing &&
      (host === `127.0.0.1:${port}` || host === `localhost:${port}`) &&
      (!request.headers.origin || request.headers.origin === `http://${host}`) &&
      url.pathname === "/api/live" &&
      lives.size < 32 &&
      timingSafeEqual(
        tokenDigest,
        createHash("sha256")
          .update(cookie ?? "")
          .digest(),
      );
    const peer = allowed
      ? await acceptWebSocket(request, socket, head).catch(() => undefined)
      : undefined;
    if (!peer) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const id = randomUUID();
    const channels = new Map<string, ChannelResponse>();
    lives.set(id, { response: peer, channels });
    peer.send(`event: live\ndata: ${JSON.stringify({ id })}\n\n`);
    peer.onClose(() => {
      lives.delete(id);
      for (const channel of channels.values()) channel.destroy();
    });
  };
  let server: ReturnType<typeof createServer>;
  let sockets: Set<Socket>;
  let clearConnection: (() => Promise<void>) | undefined;
  if (options.prebound) {
    server = options.prebound.server;
    sockets = options.prebound.sockets;
    port = options.prebound.port;
    clearConnection = options.prebound.clearConnection;
    options.prebound.attach(handle, handleUpgrade);
  } else {
    server = createServer(handle);
    // Bun's closeAllConnections() keeps a connection whose request still runs,
    // such as a pull request's comments from gh, so close() ends each socket.
    sockets = new Set<Socket>();
    server.on("connection", (socket: Socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    server.on("upgrade", handleUpgrade);
    server.requestTimeout = 35_000;
    server.headersTimeout = 10_000;
    const listenOnce = () =>
      new Promise<void>((resolvePromise, reject) => {
        const onError = (error: Error) => {
          server.removeListener("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.removeListener("error", onError);
          resolvePromise();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(options.port ?? 0, "127.0.0.1");
      });
    if (options.replacePid && options.port) {
      const deadline = Date.now() + 5_000;
      while (true) {
        try {
          await listenOnce();
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || Date.now() >= deadline)
            throw error;
          await new Promise((done) => setTimeout(done, 10));
        }
      }
    } else {
      await listenOnce();
    }
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("The local server did not open a TCP port.");
    port = address.port;
    clearConnection = options.stateDir
      ? await publishConnection(options.stateDir, {
          origin: `http://127.0.0.1:${port}`,
          token,
          pid: process.pid,
          version: 1,
        })
      : undefined;
  }
  if (options.open) {
    const command =
      process.platform === "darwin"
        ? "open"
        : process.platform === "win32"
          ? "explorer.exe"
          : "xdg-open";
    const child = spawn(command, [`http://127.0.0.1:${port}/#token=${token}`], {
      stdio: "ignore",
      detached: true,
      shell: false,
    });
    child.on("error", () => {
      /* The caller still receives a usable launch URL. */
    });
    child.unref();
  }
  const heartbeat = setInterval(() => {
    for (const stream of [...streams.keys(), ...windows]) stream.write(": heartbeat\n\n");
    for (const { response } of lives.values()) response.write(": heartbeat\n\n");
  }, 15_000);
  heartbeat.unref();
  return {
    url: `http://127.0.0.1:${port}/${options.fileMode ? "files" : ""}#token=${token}`,
    token,
    port,
    async close() {
      if (closing) return;
      closing = true;
      clearInterval(heartbeat);
      basePulls.close();
      queuedMessages.stop();
      closeTranscripts();
      found.close();
      checkoutWork.close();
      pullRequestLinks.close();
      stopSettings();
      settingsFile.close();
      for (const done of [...threadWaits]) done(undefined);
      threadFeed.close();
      checkoutChanges.close();
      const threadsStopped = threads.stop();
      for (const abort of activeRequests.keys()) abort.abort();
      for (const stream of [...streams.keys(), ...windows]) stream.end();
      // A channel's handler stops when its response closes. Bun does not emit
      // "close" for a live stream that the host ends, so end the channels here.
      for (const { response, channels } of lives.values()) {
        for (const channel of channels.values()) channel.destroy();
        response.end();
      }
      streams.clear();
      windows.clear();
      // Release the TCP port, connection descriptor, and all state-file owners
      // (owned sessions, thread pruning, service mutations/SQLite) before
      // releasing service.lock so a replacement never races on state files.
      await Promise.all([
        ownedSessions.detachAll(),
        threadsStopped,
        options.service?.close(),
        clearConnection?.(),
        new Promise<void>((resolvePromise) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolvePromise();
          };
          server.close(finish);
          server.closeAllConnections();
          for (const socket of sockets) socket.destroy();
          // Bun's node:http keeps waiting for a socket that a page's WebSocket
          // upgraded, after it ends. The port is free once `close` returns.
          setTimeout(finish, 50).unref();
        }),
      ]);
      await options.onPortReleased?.();
      const teardown = Promise.allSettled([
        ...[...watchers.values()].map(async (stop) => (await stop)()),
        ...retiringWatchers,
        registry.close(),
      ]);
      await Promise.race([teardown, new Promise((done) => setTimeout(done, 1500).unref())]);
      reviews.clear();
      notes.clear();
      if (temporaryState) await rm(temporaryState, { recursive: true, force: true });
      await options.onClose?.();
    },
  };
}
