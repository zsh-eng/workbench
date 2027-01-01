/**
 * Pure adapters translating Med's live daemon payloads (Thread, SessionSnapshot,
 * OwnedState, ReviewResponse, CommentReplyNotification) into v2 headless
 * behavior states with zero React or DOM coupling.
 */

import { annotatedPrompt, attachmentPrompt } from "@/v2/behaviors/annotations";
import { PROMPT_IMAGE_TYPES } from "@/shared/agent-inbox";
import type { z } from "zod";
import type { OwnedState } from "@/shared/owned-session";
import { finishedUnseen, needsYou, type Thread, type ThreadReview } from "@/shared/threads";
import type { AgentCommentThread } from "@/v2/behaviors/comments";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import type {
  AgentRunStatus,
  SessionTurn,
  StreamStoreState,
  TurnBlock,
} from "@/v2/behaviors/stream-store";
import type { DiffFile, DiffLine } from "@/v2/primitives/DiffViewer";
import { withSentMessages, type SentMessage } from "@/web/data/agent-inbox";
import type { notesSchema } from "@/web/data/api";
import type { SessionItem, SessionSnapshot, ToolCallState } from "@/web/data/session-store";

export function formatRelativeAge(atMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(atMs) || atMs <= 0) return "";
  const seconds = Math.max(0, Math.round((nowMs - atMs) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(atMs).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function mapAgentKind(agent: Thread["agent"]): SidebarItem["agent"] {
  if (agent === "codex") return "codex";
  if (agent === "pi") return "pi";
  return "claude";
}

/** Accepts only http(s) URLs before handing them to `window.open`. */
export function safeHttpUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export interface LinkedPull {
  readonly url: string;
  readonly title: string;
  readonly icon: "pr" | "merged" | "pr-draft";
  readonly detail?: string;
}

function pullIconOf(state?: NonNullable<ThreadReview["pullRequest"]>["state"]): LinkedPull["icon"] {
  if (state === "merged") return "merged";
  if (state === "draft") return "pr-draft";
  return "pr";
}

/** Deduplicated http(s) pull requests attached to a thread or its reviews. */
export function linkedPullsOf(thread: Thread): readonly LinkedPull[] {
  const byUrl = new Map<string, LinkedPull>();
  for (const review of thread.reviews) {
    const pr = review.pullRequest;
    const url = safeHttpUrl(pr?.url);
    if (!pr || !url || byUrl.has(url)) continue;
    byUrl.set(url, {
      url,
      title: pr.title || review.title,
      icon: pullIconOf(pr.state),
      detail: `#${pr.number}`,
    });
  }
  const topUrl = safeHttpUrl(thread.pullRequestUrl);
  if (topUrl && !byUrl.has(topUrl)) {
    const num = /\/pull\/([1-9]\d*)/.exec(topUrl)?.[1];
    byUrl.set(topUrl, {
      url: topUrl,
      title: num ? `Pull request #${num}` : "Pull request",
      icon: "pr",
      detail: num ? `#${num}` : undefined,
    });
  }
  return [...byUrl.values()];
}

/** Converts a live daemon Thread into a v2 SidebarItem (omitting Superagent). */
export function threadToSidebarItem(thread: Thread): SidebarItem | null {
  if (thread.superagent) return null;
  return {
    id: thread.id,
    title: thread.title || "Untitled thread",
    repoId: thread.repository?.id ?? thread.checkout ?? "workspace",
    repoName: thread.repository?.name ?? thread.checkout?.split("/").at(-1) ?? "workspace",
    branch: thread.branch ?? "",
    pinned: Boolean(thread.pinned),
    unread: finishedUnseen(thread),
    archived: thread.open === false,
    activity: needsYou(thread) ? "needs-input" : thread.state === "working" ? "working" : "idle",
    ...(thread.changes
      ? { diffStat: { added: thread.changes.additions, removed: thread.changes.deletions } }
      : {}),
    agent: mapAgentKind(thread.agent),
    ...(thread.externalWriter && { externalWriter: thread.externalWriter }),
    updatedAt: thread.updatedAt,
  };
}

/** Sorts live daemon threads in 1:1 flat Pinned + Recent order (no Superagent). */
export function threadsToSidebarItems(threads: readonly Thread[]): SidebarItem[] {
  const pinned = threads
    .filter((t) => t.pinned && !t.superagent)
    .toSorted((a, b) => (a.pinned ?? 0) - (b.pinned ?? 0));
  const recent = threads
    .filter((t) => !t.pinned && !t.superagent)
    .toSorted((a, b) => b.updatedAt - a.updatedAt);

  const items: SidebarItem[] = [];
  for (const thread of [...pinned, ...recent]) {
    const mapped = threadToSidebarItem(thread);
    if (mapped) items.push(mapped);
  }
  return items;
}

function commandOf(call: ToolCallState) {
  if (call.kind === "edit" || !call.rawInput || typeof call.rawInput !== "object") return;
  if ("command" in call.rawInput && typeof call.rawInput.command === "string")
    return call.rawInput.command.trim();
}

function extractToolDetail(call: ToolCallState): string | undefined {
  const parts: string[] = [];
  for (const entry of call.content) {
    if (entry.type === "content" && entry.content.type === "text" && entry.content.text.trim()) {
      parts.push(entry.content.text.trim());
    } else if (entry.type === "diff") {
      parts.push(`Modified ${entry.path}`);
    }
  }
  const command = commandOf(call);
  if (command) {
    const output =
      parts.join("\n\n") || (typeof call.rawOutput === "string" ? call.rawOutput.trim() : "");
    return [command.slice(0, 1200), output.slice(0, 4000)].filter(Boolean).join("\n\n");
  }
  if (parts.length > 0) return parts.join("\n\n").slice(0, 4000);
  if (call.rawOutput && typeof call.rawOutput === "string" && call.rawOutput.trim()) {
    return call.rawOutput.trim().slice(0, 4000);
  }
  if (call.rawInput && typeof call.rawInput === "object") {
    try {
      const json = JSON.stringify(call.rawInput, null, 2);
      if (json && json !== "{}") return json.slice(0, 1200);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function mapToolStatus(status: ToolCallState["status"]): "running" | "done" | "error" {
  if (status === "failed") return "error";
  if (status === "completed") return "done";
  return "running";
}

const displayImage = (image: { mimeType: string; data: string }) =>
  Boolean(image.data) && PROMPT_IMAGE_TYPES.some((type) => type === image.mimeType);
function userTextOf(item: Extract<SessionItem, { kind: "user" }>): string {
  return item.content
    .map((block) => {
      if (block.type === "text") return block.text;
      if (block.type === "image" && !displayImage(block)) return `[image: ${block.mimeType}]`;
      return "";
    })
    .filter(Boolean)
    .join("\n\n");
}

/** Tool calls, with the calls of their subagents. Thoughts and compactions are not calls. */
const countCalls = (items: readonly SessionItem[]): number =>
  items.reduce((sum, item) => sum + (item.kind === "tool" ? 1 + countCalls(item.items) : 0), 0);

const AGENT_NAMES = { claude: "Claude", codex: "Codex", pi: "Pi", acp: "the agent" } as const;

/** Why a message from Med waits, or that it failed, in classic Med's words. */
function deliveryOf(item: Extract<SessionItem, { kind: "user" }>): SessionTurn["delivery"] {
  const message = item.sent;
  if (!message) return item.queued ? { text: "Queued", waits: true } : undefined;
  const agent = AGENT_NAMES[message.agent];
  switch (message.delivery) {
    case "sending":
      return { text: "Sending…", waits: true };
    case "pending":
      if (!message.queued) return { text: `Waiting for ${agent} to take it` };
      // Queue, or an agent that takes messages only between turns.
      return message.afterTurn || (message.agent !== "claude" && message.agent !== "codex")
        ? { text: `Queued until ${agent}'s turn ends`, waits: true, queuedId: message.id }
        : { text: `Queued for ${agent}'s next step`, waits: true, queuedId: message.id };
    case "queued":
      return { text: `Queued for ${agent}`, waits: true };
    case "failed":
      return { text: `Not sent: ${message.error ?? "an error occurred"}`, failed: true };
    case "delivered":
      return undefined;
  }
}

/** A real time, not the 0 of an item whose time is unknown. */
const timed = (at: number) => Number.isFinite(at) && at > 0;

export interface SnapshotToStreamOptions {
  streamingReplies?: readonly { id: string; text: string }[];
  agentLabel?: string;
  ownedStatus?: OwnedState["status"];
  sentMessages?: readonly SentMessage[];
  truncated?: boolean;
  seq?: number;
}

/** Converts Med's live SessionSnapshot + streaming delta into v2 StreamStoreState. */
export function sessionSnapshotToStreamStore(
  threadId: string,
  snapshot: SessionSnapshot,
  options: SnapshotToStreamOptions = {},
): StreamStoreState {
  // Intl setup is expensive on a long transcript. Share it within a snapshot,
  // so a later render still follows changes to the system time zone.
  let clock: Intl.DateTimeFormat | undefined;
  function formatTurnTime(at: number): string {
    if (!timed(at) || at > 8.64e15) return "";
    clock ??= new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
    return clock.format(at);
  }
  const turns: SessionTurn[] = [];
  let currentAssistant: {
    id: string;
    createdAt: string;
    agentLabel?: string;
    forkId: string;
    blocks: TurnBlock[];
    /** The prompt that started the turn, or its first item when none did. */
    startedAt: number;
    /** The turn's last reply. */
    repliedAt?: number;
    /** The latest end of an item: the turn's end when it has no reply. */
    endedAt: number;
    /** The turn's last item. */
    at: number;
    toolCalls: number;
  } | null = null;
  // A prompt that the agent took, until the turn that it starts has its first item.
  let promptAt: number | undefined;
  let annotations: SessionTurn["annotations"];
  // Queued messages: they show after the turn that runs, which they do not split.
  let waiting: SessionTurn[] = [];

  const flushAssistant = () => {
    if (currentAssistant && currentAssistant.blocks.length > 0) {
      turns.push({
        id: currentAssistant.id,
        role: "assistant",
        ...(annotations && { annotations }),
        createdAt: currentAssistant.createdAt,
        ...(timed(currentAssistant.at) ? { at: currentAssistant.at } : {}),
        agentLabel: currentAssistant.agentLabel,
        forkId: currentAssistant.forkId,
        // As classic Med's fold(): from the prompt to the final reply, or to
        // the end of the last item when the turn has no reply.
        work: {
          durationMs: timed(currentAssistant.startedAt)
            ? Math.max(
                0,
                (currentAssistant.repliedAt ?? currentAssistant.endedAt) -
                  currentAssistant.startedAt,
              )
            : 0,
          toolCalls: currentAssistant.toolCalls,
        },
        blocks: currentAssistant.blocks,
      });
    }
    currentAssistant = null;
    turns.push(...waiting);
    waiting = [];
  };

  /** The turn that `item` belongs to, with the item's time and end counted. */
  const ensureAssistant = (id: string, at: number, endedAt = at) => {
    if (!currentAssistant) {
      currentAssistant = {
        id,
        createdAt: formatTurnTime(at),
        agentLabel: options.agentLabel,
        forkId: "",
        blocks: [],
        startedAt: promptAt ?? at,
        endedAt,
        at,
        toolCalls: 0,
      };
      promptAt = undefined;
    }
    currentAssistant.at = at;
    currentAssistant.endedAt = Math.max(currentAssistant.endedAt, endedAt);
    return currentAssistant;
  };

  const mergedItems = options.sentMessages?.length
    ? withSentMessages(snapshot.items, [...options.sentMessages], {
        truncated: options.truncated ?? false,
      })
    : snapshot.items;

  for (const item of mergedItems) {
    switch (item.kind) {
      case "user": {
        // A message that waits for the turn that runs, or that failed, starts
        // no turn and does not end the one that runs, as in classic Med's
        // fold(): it shows after that turn.
        const delivery = deliveryOf(item);
        const parked = Boolean(item.queued || delivery?.waits || delivery?.failed);
        if (!parked) {
          flushAssistant();
          promptAt = item.at;
        }
        const raw = userTextOf(item).trim();
        // The client that wrote the prompt can differ from the agent running it.
        const parsed = annotatedPrompt(raw);
        const request = parsed?.request ?? raw;
        if (!parked) annotations = parsed?.annotations;
        const images = item.content.flatMap((block) =>
          block.type === "image" && displayImage(block) ? [block] : [],
        );
        const manifest = attachmentPrompt(
          request,
          item.content
            .filter(
              (b) =>
                b.type === "image" ||
                (b.type === "resource_link" && b.name === "Image unavailable"),
            )
            .map((b) => b.type === "image" && displayImage(b)),
        );
        const text = manifest?.request ?? request;
        const files = [...(manifest?.files ?? [])];
        const videos = [...(manifest?.videos ?? [])];
        for (const block of item.content) {
          if (block.type !== "resource_link" || (manifest && block.name === "Image unavailable"))
            continue;
          if (block.video) {
            const video = block.video;
            const index = videos.findIndex(
              (v) =>
                v.name === video.name && "path" in v && ("data" in video || video.path === v.path),
            );
            if (index === -1) videos.push(video);
            else videos[index] = video;
          } else if (!files.includes(block.name)) files.push(block.name);
        }
        const references = files.filter((name) => !videos.some((v) => v.name === name));
        if (!text && !parsed && !images.length && !videos.length && !references.length) break;
        (parked ? waiting : turns).push({
          id: item.id,
          role: "user",
          ...(parsed && { annotations: parsed.annotations }),
          ...((threadId.startsWith("pi-") || threadId.startsWith("acp-")) &&
          !parked &&
          item.id.startsWith("pi-prompt:")
            ? { forkId: item.id.slice("pi-prompt:".length) }
            : {}),
          createdAt: formatTurnTime(item.at),
          ...(timed(item.at) ? { at: item.at } : {}),
          ...(delivery ? { delivery } : {}),
          ...(images.length ? { images } : {}),
          ...(references.length ? { files: references } : {}),
          ...(videos.length ? { videos: videos.map((v) => ({ ...v, threadId })) } : {}),
          blocks: text ? [{ id: `${item.id}:md`, kind: "markdown", text }] : [],
        });
        break;
      }
      case "agent": {
        if (!item.text.trim()) break;
        const turn = ensureAssistant(item.id, item.at);
        // Only real transcript agent message IDs (not tool/thought/stream IDs) are valid fork targets.
        if (!item.id.startsWith("stream:")) {
          turn.forkId = threadId.startsWith("codex-")
            ? (item.completedTurnId ?? "")
            : threadId.startsWith("pi-") || threadId.startsWith("acp-")
              ? ""
              : item.id;
        }
        if (!item.commentary) turn.repliedAt = item.at;
        turn.blocks.push({
          id: `${item.id}:md`,
          kind: "markdown",
          text: item.text,
          ...(item.commentary && { commentary: true }),
        });
        if (item.endsTurn) flushAssistant();
        break;
      }
      case "tool": {
        const turn = ensureAssistant(item.id, item.at, item.endedAt ?? item.at);
        turn.toolCalls += 1 + countCalls(item.items);
        turn.blocks.push({
          id: item.id,
          kind: "tool",
          name: item.call.tool ?? item.call.kind,
          summary: item.call.exchange
            ? `Messages ${item.call.exchange.direction} ${item.call.exchange.peer}`
            : item.call.title || item.call.kind,
          ...(item.call.exchange && { exchange: item.call.exchange.route ?? `unknown:${item.id}` }),
          ...(commandOf(item.call) && { command: true }),
          detail:
            item.call.exchange && item.call.status !== "failed"
              ? item.call.exchange.body
              : extractToolDetail(item.call),
          status: mapToolStatus(item.call.status),
        });
        break;
      }
      case "thought": {
        const detail = item.text.trim().slice(0, 4000);
        if (!detail) break;
        const turn = ensureAssistant(item.id, item.at);
        // Codex often starts with a bold heading. The collapsed row is
        // plain text. Keep the original in the searchable detail.
        const firstLine = detail.split("\n", 1)[0]!.trimEnd();
        const heading = firstLine.replace(/^\*\*([\p{L}\p{N}][^*]*)\*\*$/u, "$1");
        turn.blocks.push({
          id: item.id,
          kind: "tool",
          name: "Thought",
          summary: heading.slice(0, 96),
          detail,
          status: "done",
        });
        break;
      }
      case "notice": {
        const body = item.description
          ? `> **${item.title}**\n> ${item.description}`
          : `> **${item.title}**`;
        // A prompt that a schedule enqueued starts a turn, as the user's does:
        // it stands alone before the turn, whose work it times.
        if (item.scheduled === true) flushAssistant();
        ensureAssistant(item.id, item.at).blocks.push({
          id: `${item.id}:notice`,
          kind: "markdown",
          text: body,
          notice: item.scheduled === true ? "scheduled" : item.severity,
        });
        if (item.scheduled === true) {
          flushAssistant();
          promptAt = item.at;
        }
        break;
      }
      case "compaction": {
        const turn = ensureAssistant(item.id, item.at);
        turn.blocks.push({
          id: item.id,
          kind: "tool",
          name: "Context",
          summary: item.failed ? "Compaction failed" : "Compacted earlier conversation",
          detail: item.summary,
          status: item.failed ? "error" : "done",
        });
        break;
      }
    }
  }

  // The session hook has already removed the replies in the transcript.
  // Several may still be waiting for the saved copy. Keep separate blocks
  // so a partial Markdown fence cannot swallow the next reply.
  const openTurn = () => currentAssistant;
  for (const reply of options.streamingReplies ?? []) {
    const turn = openTurn() ?? ensureAssistant(`stream:${threadId}`, Date.now());
    turn.blocks.push({ id: `stream:${reply.id}:md`, kind: "markdown", text: reply.text });
  }

  flushAssistant();

  const isStreaming =
    snapshot.running ||
    options.ownedStatus === "working" ||
    options.ownedStatus === "starting" ||
    Boolean(options.streamingReplies?.length);

  const status: AgentRunStatus = isStreaming ? "streaming" : "idle";

  return {
    threadId,
    status,
    turns,
    seq: options.seq ?? turns.length,
  };
}

export interface PatchFileMeta {
  readonly path: string;
  readonly status: string;
  readonly additions: number;
  readonly deletions: number;
}

function mapFileStatus(status: string | undefined): DiffFile["status"] {
  const s = (status ?? "").toLowerCase();
  if (s === "added" || s === "a" || s === "untracked") return "added";
  if (s === "deleted" || s === "d") return "deleted";
  return "modified";
}

/**
 * A path as Git writes it in quotes, which it does for a name that is not
 * ASCII: `"caf\303\251.md"` is `café.md`. A path with no quotes is as it is.
 */
function unquotedPath(path: string): string {
  if (!/^".*"$/.test(path)) return path;
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  const escapes: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 };
  for (const [part, escaped] of path.slice(1, -1).matchAll(/\\([0-7]{3}|.)|[^\\]+/g)) {
    if (escaped === undefined) bytes.push(...encoder.encode(part));
    else if (escaped.length === 3) bytes.push(Number.parseInt(escaped, 8));
    else bytes.push(escapes[escaped] ?? escaped.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Parses a unified git patch into v2 DiffFile entries for BranchDiffView / GuidedReviewView. */
export function parseUnifiedPatchToDiffFiles(
  patch: string,
  meta: readonly PatchFileMeta[] = [],
): DiffFile[] {
  const metaByPath = new Map(meta.map((entry) => [entry.path, entry]));
  const files: DiffFile[] = [];

  if (!patch.trim()) {
    return meta.map((entry) => ({
      path: entry.path,
      status: mapFileStatus(entry.status),
      added: entry.additions,
      removed: entry.deletions,
      hunkHeader: "@@ -0,0 +0,0 @@",
      lines: [],
    }));
  }

  const sections = patch.split(/^diff --git /m).filter((chunk) => chunk.trim().length > 0);
  for (const section of sections) {
    const rawLines = section.split("\n");
    const header = rawLines[0] ?? "";
    const quoted = /^"a\/(?:[^"\\]|\\.)*" ("b\/(?:[^"\\]|\\.)*")\s*$/.exec(header);
    const pathMatch = /a\/(.+?)\s+b\/(.+)$/.exec(header);
    let path = quoted ? unquotedPath(quoted[1]!).slice(2) : (pathMatch?.[2] ?? "");
    let isNew = false;
    let isDeleted = false;
    let hunkHeader = "";
    const lines: DiffLine[] = [];
    let oldLine = 0;
    let newLine = 0;
    let added = 0;
    let removed = 0;
    let inHunk = false;

    for (let i = 1; i < rawLines.length; i++) {
      const line = rawLines[i]!;
      if (line.startsWith("new file mode")) {
        isNew = true;
        continue;
      }
      if (line.startsWith("deleted file mode")) {
        isDeleted = true;
        continue;
      }
      if (line.startsWith('+++ "b/')) {
        path = unquotedPath(line.slice(4).trimEnd()).slice(2);
        continue;
      }
      if (line.startsWith("+++ b/")) {
        // Git ends a path that has a space with a tab.
        path = line.slice(6).replace(/\t$/, "");
        continue;
      }
      if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("index ")) {
        continue;
      }
      if (line.startsWith("@@")) {
        inHunk = true;
        if (!hunkHeader) hunkHeader = line;
        const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        oldLine = m ? Number(m[1]) : 1;
        newLine = m ? Number(m[2]) : 1;
        continue;
      }
      if (!inHunk) continue;
      if (line.startsWith("\\ No newline at end of file")) continue;
      if (line.startsWith("+")) {
        added++;
        lines.push({ kind: "add", newLine: newLine++, text: line.slice(1) });
      } else if (line.startsWith("-")) {
        removed++;
        lines.push({ kind: "del", oldLine: oldLine++, text: line.slice(1) });
      } else if (line.startsWith(" ")) {
        lines.push({
          kind: "context",
          oldLine: oldLine++,
          newLine: newLine++,
          text: line.slice(1),
        });
      }
    }

    if (!path) continue;
    const entry = metaByPath.get(path);
    files.push({
      path,
      status: entry
        ? mapFileStatus(entry.status)
        : isNew
          ? "added"
          : isDeleted
            ? "deleted"
            : "modified",
      added: entry ? entry.additions : added,
      removed: entry ? entry.deletions : removed,
      hunkHeader: hunkHeader || "@@ -1,1 +1,1 @@",
      lines,
    });
  }

  return files;
}

/** Groups the daemon's flat review notes into v2 comment threads: a root and its replies. */
export function mapDaemonNotesToAgentThreads(
  notes: z.infer<typeof notesSchema>["notes"],
): AgentCommentThread[] {
  const roots = notes.filter((n) => !n.parentId);
  const childrenByParent = new Map<string, typeof notes>();
  for (const note of notes) {
    if (!note.parentId) continue;
    const list = childrenByParent.get(note.parentId) ?? [];
    list.push(note);
    childrenByParent.set(note.parentId, list);
  }
  return roots.map((root) => {
    const childReplies = childrenByParent.get(root.id) ?? [];
    const hasAgentReply = childReplies.some((r) => Boolean(r.author));
    return {
      id: root.id,
      path: root.path,
      line: root.line,
      ...(root.endLine ? { endLine: root.endLine } : {}),
      ...(root.side === "old" ? { side: "old" as const } : {}),
      status: hasAgentReply ? "replied" : "draft",
      replies: [
        {
          id: root.id,
          author: root.author?.name ?? "You",
          role: root.author ? "agent" : "user",
          body: root.text,
          createdAt: formatRelativeAge(Date.parse(root.createdAt)) || "now",
        },
        ...childReplies.map((child) => ({
          id: child.id,
          author: child.author?.name ?? "You",
          role: (child.author ? "agent" : "user") as "agent" | "user",
          body: child.text,
          createdAt: formatRelativeAge(Date.parse(child.createdAt)) || "now",
        })),
      ],
    };
  });
}
