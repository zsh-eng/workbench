/**
 * Clean-slate connector & agent-behavior contracts.
 *
 * Design principles:
 * - Core daemon owns only auth, HTTP/WS transport, Git primitives, and local state.
 * - GitHub runs over `gh` CLI with explicit multi-host enterprise support (`--hostname`).
 * - Dashboards are provider-agnostic: creators supply their own data loaders & caching.
 * - Custom Palettes act as lightweight plugins (including quick-viewing Obsidian notes).
 * - Agents invoke typed behaviors (CLI or RPC) instead of legacy foreground CLI modes.
 */

import type { GitHubReviewEvent } from "./comments";
import type { StreamEvent } from "./stream-store";

/** Multi-host GitHub connector powered by `gh` CLI (supports github.com + Enterprise domains). */
export interface GitHubHostConfig {
  /** Domain passed to `gh --hostname <host>`, e.g. "github.com" or "github.corp.internal". */
  readonly hostname: string;
  readonly authenticated: boolean;
  readonly viewerLogin?: string;
}

export interface PullRequestCheck {
  readonly id: string;
  readonly name: string;
  readonly status: "passed" | "failed" | "running" | "neutral";
  readonly duration?: string;
  readonly summary?: string;
  readonly logSnippet?: string;
}

export interface PullRequestCommit {
  readonly sha: string;
  readonly shortSha: string;
  readonly message: string;
  readonly author: string;
  readonly authoredAt: string;
  readonly filesChanged: number;
  readonly added: number;
  readonly removed: number;
}

export type PullRequestTimelineEvent =
  | {
      readonly id: string;
      readonly kind: "commits";
      readonly at: string;
      readonly commits: readonly PullRequestCommit[];
    }
  | {
      readonly id: string;
      readonly kind: "review";
      readonly at: string;
      readonly author: string;
      readonly verdict: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED";
      readonly body?: string;
    }
  | {
      readonly id: string;
      readonly kind: "comment";
      readonly at: string;
      readonly author: string;
      readonly authorAssociation?: string;
      readonly body: string;
    }
  | {
      readonly id: string;
      readonly kind: "force-push";
      readonly at: string;
      readonly actor: string;
      readonly beforeSha: string;
      readonly afterSha: string;
    };

export interface PullRequestDetail {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly state: "open" | "draft" | "merged" | "closed";
  readonly author: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly body: string;
  readonly added: number;
  readonly removed: number;
  readonly changedFiles: number;
  readonly mergeable: "mergeable" | "conflicting" | "blocked";
  readonly reviewers: readonly {
    readonly login: string;
    readonly state: "approved" | "changes" | "pending";
  }[];
  readonly checks: readonly PullRequestCheck[];
  readonly commits: readonly PullRequestCommit[];
  readonly timeline: readonly PullRequestTimelineEvent[];
}

export interface GitHubConnector {
  listHosts(): Promise<readonly GitHubHostConfig[]>;
  getPullRequest(
    host: string,
    owner: string,
    repo: string,
    number: number,
  ): Promise<PullRequestDetail>;
  submitReview(input: {
    host: string;
    owner: string;
    repo: string;
    number: number;
    event: GitHubReviewEvent;
    body?: string;
    comments: readonly { path: string; line: number; body: string }[];
  }): Promise<void>;
  postIssueComment(input: {
    host: string;
    owner: string;
    repo: string;
    number: number;
    body: string;
  }): Promise<void>;
}

/**
 * Builds `gh` CLI argv + environment respecting GitHub Enterprise hostnames.
 * `gh` honors `GH_HOST` across all subcommands (`pr`, `api`, `issue`, `auth`),
 * avoiding invalid global `--hostname` flags before subcommands.
 */
export function ghCommandEnv(
  hostname: string,
  args: readonly string[],
): { readonly args: readonly string[]; readonly env: Readonly<Record<string, string>> } {
  const normalized = hostname.trim();
  const isEnterprise = Boolean(normalized) && normalized !== "github.com";
  return {
    args: [...args],
    env: isEnterprise ? { GH_HOST: normalized } : {},
  };
}

/** Provider-agnostic Dashboard connector (creator owns data fetching & caching). */
export type DashboardPanelData =
  | {
      readonly kind: "stat";
      readonly value: string;
      readonly delta?: string;
      readonly tone?: "neutral" | "good" | "warn";
    }
  | {
      readonly kind: "series";
      readonly points: readonly { readonly x: string; readonly y: number }[];
      readonly unit?: string;
    }
  | {
      readonly kind: "table";
      readonly columns: readonly string[];
      readonly rows: readonly (readonly string[])[];
    };

export interface DashboardPanelSpec {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly width?: "half" | "full";
  readonly data: DashboardPanelData;
}

export interface DashboardSpec {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly updatedAt: string;
  readonly panels: readonly DashboardPanelSpec[];
}

export interface DashboardConnector {
  list(): Promise<readonly { id: string; title: string }[]>;
  load(id: string, params?: Readonly<Record<string, string>>): Promise<DashboardSpec>;
}

/** Lightweight Obsidian / Markdown notes reader (no heavy core SQLite indexer required). */
export interface NoteEntry {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly path: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly excerpt: string;
}

export interface NotesSource {
  list(query?: string): Promise<readonly NoteEntry[]>;
  read(sourceId: string, path: string): Promise<{ entry: NoteEntry; markdown: string }>;
}

/** Extensible Palette plugin contract (custom palettes, commands, Obsidian note pickers). */
export interface PaletteCommandItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly shortcut?: string;
  readonly kind: "command" | "thread" | "note" | "pr" | "file" | "plugin";
  readonly run: () => void;
}

export interface PalettePlugin {
  readonly id: string;
  readonly title: string;
  readonly keyword?: string;
  readonly placeholder: string;
  items(query: string): readonly PaletteCommandItem[];
}

/** Uniform agent connector contract (Claude Code, Codex, Pi). */
export interface AgentConnector {
  readonly kind: "claude" | "codex" | "pi";
  stream(sessionId: string, onEvent: (event: StreamEvent) => void): () => void;
  send(
    sessionId: string,
    input: { text: string; tokens: readonly { kind: string; value: string }[] },
  ): Promise<void>;
  stop(sessionId: string): Promise<void>;
}

/**
 * Executable agent behaviors (UI SDK-style `act` / `snapshot` contract).
 * Both CLI commands (`med review`, `med reply`) and local RPC dispatch into this registry.
 */
export interface AgentBehaviorMap {
  "review.create": {
    input: { threadId?: string; title: string; summary: string; sections: readonly string[] };
    output: { reviewId: string; attachedToThread?: string };
  };
  "comment.reply": {
    input: { commentId: string; body: string };
    output: { replyId: string };
  };
  "note.open": {
    input: { sourceId: string; path: string };
    output: { opened: boolean };
  };
}

export type AgentBehaviorName = keyof AgentBehaviorMap;

export interface BehaviorRegistry {
  act<K extends AgentBehaviorName>(
    name: K,
    input: AgentBehaviorMap[K]["input"],
  ): Promise<AgentBehaviorMap[K]["output"]>;
}
