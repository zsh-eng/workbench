/**
 * Layer A of the Session Thread architecture: pure in-memory stream store.
 *
 * Normalizes agent events (Claude, Codex, Pi) into an immutable Turn/Block list
 * with zero DOM or scroll coupling. Session-attached reviews live directly in
 * the turn stream as live-updating blocks rather than orphan links.
 */

export type AgentRunStatus = "idle" | "streaming" | "interrupted" | "error";

export type TurnBlock =
  | {
      readonly id: string;
      readonly kind: "markdown";
      readonly text: string;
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
  };
  readonly blocks: readonly TurnBlock[];
}

export interface StreamStoreState {
  readonly threadId: string;
  readonly status: AgentRunStatus;
  readonly turns: readonly SessionTurn[];
  readonly seq: number;
}

export type StreamEvent =
  | { type: "user-turn"; id: string; createdAt: string; text: string }
  | { type: "assistant-start"; id: string; createdAt: string; agentLabel?: string }
  | { type: "text-delta"; turnId: string; blockId: string; delta: string }
  | {
      type: "tool-upsert";
      turnId: string;
      blockId: string;
      name: string;
      summary: string;
      detail?: string;
      status: "running" | "done" | "error";
    }
  | {
      type: "review-upsert";
      turnId: string;
      blockId: string;
      reviewId: string;
      title: string;
      summary: string;
      files: number;
      added: number;
      removed: number;
      comments: number;
      revision: number;
    }
  | { type: "assistant-done"; turnId: string; status?: Exclude<AgentRunStatus, "streaming"> };

export function createStreamStore(
  threadId: string,
  turns: readonly SessionTurn[] = [],
  status: AgentRunStatus = "idle",
): StreamStoreState {
  return { threadId, status, turns: [...turns], seq: 0 };
}

function mapTurn(
  turns: readonly SessionTurn[],
  turnId: string,
  updater: (turn: SessionTurn) => SessionTurn,
): readonly SessionTurn[] {
  let changed = false;
  const next = turns.map((turn) => {
    if (turn.id !== turnId) return turn;
    changed = true;
    return updater(turn);
  });
  return changed ? next : turns;
}

export function streamStoreReducer(state: StreamStoreState, event: StreamEvent): StreamStoreState {
  switch (event.type) {
    case "user-turn": {
      if (state.turns.some((turn) => turn.id === event.id)) return state;
      return {
        ...state,
        seq: state.seq + 1,
        turns: [
          ...state.turns,
          {
            id: event.id,
            role: "user",
            createdAt: event.createdAt,
            blocks: [{ id: `${event.id}:md`, kind: "markdown", text: event.text }],
          },
        ],
      };
    }
    case "assistant-start": {
      if (state.turns.some((turn) => turn.id === event.id)) {
        return { ...state, status: "streaming", seq: state.seq + 1 };
      }
      return {
        ...state,
        status: "streaming",
        seq: state.seq + 1,
        turns: [
          ...state.turns,
          {
            id: event.id,
            role: "assistant",
            createdAt: event.createdAt,
            agentLabel: event.agentLabel,
            blocks: [],
          },
        ],
      };
    }
    case "text-delta": {
      return {
        ...state,
        status: "streaming",
        seq: state.seq + 1,
        turns: mapTurn(state.turns, event.turnId, (turn) => {
          const idx = turn.blocks.findIndex(
            (block) => block.id === event.blockId && block.kind === "markdown",
          );
          if (idx === -1) {
            return {
              ...turn,
              blocks: [...turn.blocks, { id: event.blockId, kind: "markdown", text: event.delta }],
            };
          }
          const existing = turn.blocks[idx]!;
          if (existing.kind !== "markdown") return turn;
          const blocks = [...turn.blocks];
          blocks[idx] = { ...existing, text: existing.text + event.delta };
          return { ...turn, blocks };
        }),
      };
    }
    case "tool-upsert": {
      return {
        ...state,
        seq: state.seq + 1,
        turns: mapTurn(state.turns, event.turnId, (turn) => {
          const nextBlock: TurnBlock = {
            id: event.blockId,
            kind: "tool",
            name: event.name,
            summary: event.summary,
            detail: event.detail,
            status: event.status,
          };
          const idx = turn.blocks.findIndex((block) => block.id === event.blockId);
          if (idx === -1) return { ...turn, blocks: [...turn.blocks, nextBlock] };
          const blocks = [...turn.blocks];
          blocks[idx] = nextBlock;
          return { ...turn, blocks };
        }),
      };
    }
    case "review-upsert": {
      const nextBlock: TurnBlock = {
        id: event.blockId,
        kind: "review-card",
        reviewId: event.reviewId,
        title: event.title,
        summary: event.summary,
        files: event.files,
        added: event.added,
        removed: event.removed,
        comments: event.comments,
        revision: event.revision,
      };
      return {
        ...state,
        seq: state.seq + 1,
        turns: mapTurn(state.turns, event.turnId, (turn) => {
          const idx = turn.blocks.findIndex(
            (block) =>
              block.id === event.blockId ||
              (block.kind === "review-card" && block.reviewId === event.reviewId),
          );
          if (idx === -1) return { ...turn, blocks: [...turn.blocks, nextBlock] };
          const blocks = [...turn.blocks];
          blocks[idx] = nextBlock;
          return { ...turn, blocks };
        }),
      };
    }
    case "assistant-done":
      return {
        ...state,
        status: event.status ?? "idle",
        seq: state.seq + 1,
      };
  }
}

export function extractTurnSearchText(turn: SessionTurn): string {
  return turn.blocks
    .map((block) => {
      if (block.kind === "markdown") return block.text;
      if (block.kind === "tool") return `${block.name} ${block.summary} ${block.detail ?? ""}`;
      return `${block.title} ${block.summary}`;
    })
    .join("\n");
}
