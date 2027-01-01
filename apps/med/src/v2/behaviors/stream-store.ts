import type { PromptVideo } from "@/shared/agent-session";
/**
 * The shape of a thread for the thread view: turns, and blocks in a turn.
 * It has no DOM or scroll in it. `app/daemon-adapter.ts` builds it from the
 * host's session snapshot.
 */

import type { ResponseAnnotation } from "./annotations";

export type AgentRunStatus = "idle" | "streaming" | "interrupted" | "error";

export type TurnBlock =
  | {
      readonly id: string;
      readonly kind: "markdown";
      readonly text: string;
      readonly commentary?: boolean;
      /**
       * The text is a notice from the session, not the agent's words, so it is
       * never the turn's reply. `scheduled` is a prompt that a schedule enqueued.
       */
      readonly notice?: "info" | "warning" | "error" | "scheduled";
    }
  | {
      readonly id: string;
      readonly kind: "tool";
      readonly name: string;
      readonly summary: string;
      readonly detail?: string;
      readonly command?: boolean;
      readonly exchange?: string;
      readonly status: "running" | "done" | "error";
    }
  | {
      readonly id: string;
      readonly kind: "review-card";
      readonly reviewId: string;
      readonly title: string;
      readonly summary: string;
      readonly files: number;
      readonly added: number;
      readonly removed: number;
      readonly comments: number;
      readonly revision: number;
    };

export interface SessionTurn {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly createdAt: string;
  /** When the turn's last item came, in epoch milliseconds: the thread shows its age. */
  readonly at?: number;
  readonly annotations?: readonly ResponseAnnotation[];
  readonly files?: readonly string[];
  readonly videos?: readonly (PromptVideo & {
    threadId: string;
  })[];
  readonly images?: readonly { data: string; mimeType: string }[];
  readonly agentLabel?: string;
  /** Transcript message ID valid for `POST /api/sessions/:id/fork`; empty string if non-forkable. */
  readonly forkId?: string;
  /**
   * An assistant turn's work, for its "Worked for" row: the time from the
   * prompt that started the turn to its final reply, and its tool calls with
   * those of its subagents.
   */
  readonly work?: { readonly durationMs: number; readonly toolCalls: number };
  /**
   * A user message that the agent has not taken: why it waits, or that it
   * failed. `waits` is a message that the turn that runs takes or that waits
   * for its end; it starts no turn of its own.
   */
  readonly delivery?: {
    readonly text: string;
    readonly failed?: boolean;
    readonly waits?: boolean;
    readonly queuedId?: string;
  };
  readonly blocks: readonly TurnBlock[];
}

export interface StreamStoreState {
  readonly threadId: string;
  readonly status: AgentRunStatus;
  readonly turns: readonly SessionTurn[];
  readonly seq: number;
}

export function blockSearchText(block: TurnBlock) {
  if (block.kind === "markdown") return block.text;
  if (block.kind === "tool") return `${block.name} ${block.summary} ${block.detail ?? ""}`;
  return `${block.title} ${block.summary}`;
}

export function extractTurnSearchText(turn: SessionTurn): string {
  const prompt =
    turn.role === "user"
      ? turn.annotations?.map((a) => [a.text, a.annotation].join("\n"))
      : undefined;
  return [
    ...(turn.files ?? []),
    ...(turn.videos?.map((v) => v.name) ?? []),
    ...(prompt ?? []),
    ...turn.blocks.map(blockSearchText),
  ].join("\n");
}
