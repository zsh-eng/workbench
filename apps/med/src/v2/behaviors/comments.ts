/**
 * Strictly separated comment state machines:
 * 1. Local Agent Comments: draft on diff/file line -> send to agent -> agent replies -> resolve.
 * 2. Remote GitHub PR Comments: gated on GitHub connector auth; supports pending review batches
 *    and explicit remote submission so local scratch notes never leak to GitHub.
 */

export interface CommentReply {
  readonly id: string;
  readonly author: string;
  readonly role: "user" | "agent" | "github-reviewer";
  readonly body: string;
  readonly createdAt: string;
}

export interface AgentCommentThread {
  readonly id: string;
  readonly path: string;
  readonly line: number;
  readonly endLine?: number;
  /** The lines are of the file before the change. */
  readonly side?: "old";
  readonly status: "draft" | "sent" | "replied" | "resolved";
  readonly previousStatus?: "draft" | "sent" | "replied";
  readonly replies: readonly CommentReply[];
}

export type AgentCommentsAction =
  | {
      type: "add-draft";
      id: string;
      path: string;
      line: number;
      endLine?: number;
      side?: "old";
      body: string;
      createdAt: string;
    }
  | { type: "send-to-agent"; ids?: readonly string[] }
  | {
      type: "agent-reply";
      threadId: string;
      replyId: string;
      agentName: string;
      body: string;
      createdAt: string;
    }
  | { type: "user-reply"; threadId: string; replyId: string; body: string; createdAt: string }
  | { type: "toggle-resolve"; threadId: string };

export function agentCommentsReducer(
  threads: readonly AgentCommentThread[],
  action: AgentCommentsAction,
): readonly AgentCommentThread[] {
  switch (action.type) {
    case "add-draft":
      return [
        ...threads,
        {
          id: action.id,
          path: action.path,
          line: action.line,
          ...(action.endLine !== undefined && { endLine: action.endLine }),
          ...(action.side && { side: action.side }),
          status: "draft",
          replies: [
            {
              id: `${action.id}:0`,
              author: "You",
              role: "user",
              body: action.body,
              createdAt: action.createdAt,
            },
          ],
        },
      ];
    case "send-to-agent": {
      const targetIds = action.ids ? new Set(action.ids) : null;
      return threads.map((thread) => {
        if (thread.status !== "draft") return thread;
        if (targetIds && !targetIds.has(thread.id)) return thread;
        return { ...thread, status: "sent" };
      });
    }
    case "agent-reply":
      return threads.map((thread) =>
        thread.id === action.threadId
          ? {
              ...thread,
              status: "replied",
              replies: [
                ...thread.replies,
                {
                  id: action.replyId,
                  author: action.agentName,
                  role: "agent",
                  body: action.body,
                  createdAt: action.createdAt,
                },
              ],
            }
          : thread,
      );
    case "user-reply":
      return threads.map((thread) =>
        thread.id === action.threadId
          ? {
              ...thread,
              status: "draft",
              replies: [
                ...thread.replies,
                {
                  id: action.replyId,
                  author: "You",
                  role: "user",
                  body: action.body,
                  createdAt: action.createdAt,
                },
              ],
            }
          : thread,
      );
    case "toggle-resolve":
      return threads.map((thread) =>
        thread.id === action.threadId
          ? thread.status === "resolved"
            ? {
                ...thread,
                status: thread.previousStatus ?? "replied",
                previousStatus: undefined,
              }
            : {
                ...thread,
                previousStatus: thread.status,
                status: "resolved",
              }
          : thread,
      );
  }
}

export type GitHubReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

export interface GitHubCommentThread {
  readonly id: string;
  readonly host: string;
  readonly prNumber: number;
  readonly path: string;
  readonly line: number;
  readonly endLine?: number;
  /** The lines are of the file before the change. */
  readonly side?: "old";
  readonly state: "pending" | "submitted" | "outdated" | "resolved";
  readonly previousState?: "submitted" | "outdated";
  readonly replies: readonly CommentReply[];
}

export interface GitHubReviewState {
  readonly connectorReady: boolean;
  readonly host: string;
  readonly viewerLogin?: string;
  readonly threads: readonly GitHubCommentThread[];
  readonly lastSubmitted?: {
    readonly event: GitHubReviewEvent;
    readonly count: number;
    readonly at: string;
  };
}

export type GitHubReviewAction =
  | {
      type: "add-pending";
      id: string;
      prNumber: number;
      path: string;
      line: number;
      endLine?: number;
      side?: "old";
      body: string;
      createdAt: string;
    }
  | { type: "reply"; threadId: string; replyId: string; body: string; createdAt: string }
  | { type: "submit-review"; event: GitHubReviewEvent; submittedAt: string }
  | { type: "toggle-resolve"; threadId: string }
  | { type: "set-connector"; ready: boolean; viewerLogin?: string };

export function githubReviewReducer(
  state: GitHubReviewState,
  action: GitHubReviewAction,
): GitHubReviewState {
  switch (action.type) {
    case "set-connector":
      return { ...state, connectorReady: action.ready, viewerLogin: action.viewerLogin };
    case "add-pending":
      if (!state.connectorReady) return state;
      return {
        ...state,
        threads: [
          ...state.threads,
          {
            id: action.id,
            host: state.host,
            prNumber: action.prNumber,
            path: action.path,
            line: action.line,
            ...(action.endLine !== undefined && { endLine: action.endLine }),
            ...(action.side && { side: action.side }),
            state: "pending",
            replies: [
              {
                id: `${action.id}:0`,
                author: state.viewerLogin ?? "you",
                role: "github-reviewer",
                body: action.body,
                createdAt: action.createdAt,
              },
            ],
          },
        ],
      };
    case "reply":
      if (!state.connectorReady) return state;
      return {
        ...state,
        threads: state.threads.map((thread) =>
          thread.id === action.threadId
            ? {
                ...thread,
                replies: [
                  ...thread.replies,
                  {
                    id: action.replyId,
                    author: state.viewerLogin ?? "you",
                    role: "github-reviewer",
                    body: action.body,
                    createdAt: action.createdAt,
                  },
                ],
              }
            : thread,
        ),
      };
    case "submit-review": {
      if (!state.connectorReady) return state;
      let count = 0;
      const threads = state.threads.map((thread) => {
        if (thread.state !== "pending") return thread;
        count++;
        return { ...thread, state: "submitted" as const };
      });
      return {
        ...state,
        threads,
        lastSubmitted: { event: action.event, count, at: action.submittedAt },
      };
    }
    case "toggle-resolve":
      if (!state.connectorReady) return state;
      return {
        ...state,
        threads: state.threads.map((thread) => {
          if (thread.id !== action.threadId || thread.state === "pending") return thread;
          if (thread.state === "resolved") {
            return {
              ...thread,
              state: thread.previousState ?? "submitted",
              previousState: undefined,
            };
          }
          return { ...thread, previousState: thread.state, state: "resolved" };
        }),
      };
  }
}
