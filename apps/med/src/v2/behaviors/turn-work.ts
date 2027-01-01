import {
  blockSearchText,
  type SessionTurn,
  type StreamStoreState,
  type TurnBlock,
} from "@/v2/behaviors/stream-store";

/** A turn's blocks in two parts: the work that folds, and what stays in view. */
export interface FoldedTurn {
  /** Thoughts, commentary and tool calls before the final reply, in order. */
  readonly work: readonly TurnBlock[];
  /** The final reply, review cards, and failed calls. */
  readonly shown: readonly TurnBlock[];
}

/** A turn's reply: the agent's last text. A notice from the session is not a reply. */
export function replyIndex(turn: SessionTurn): number {
  return turn.blocks.findLastIndex(
    (block) => block.kind === "markdown" && !block.notice && !block.commentary,
  );
}

/**
 * A finished turn's work folds into one "Worked for" row, as in Codex: what
 * the agent did between the prompt and its final reply. The turn that runs
 * does not fold, so its steps show as they happen. A failed call, a review
 * card, an error notice and a schedule's prompt stay in view.
 */
export function foldTurn(turn: SessionTurn, live: boolean): FoldedTurn {
  if (turn.role !== "assistant" || live) return { work: [], shown: turn.blocks };
  const final = replyIndex(turn);
  // Losing the live signal (reconnect, interruption, or a snapshot from
  // the Desktop index) isn't a final answer. Keep public updates readable.
  if (final < 0 && turn.blocks.some((block) => block.kind === "markdown" && block.commentary))
    return { work: [], shown: turn.blocks };
  const work: TurnBlock[] = [];
  const shown: TurnBlock[] = [];
  turn.blocks.forEach((block, index) => {
    const stays =
      index === final ||
      block.kind === "review-card" ||
      (block.kind === "tool" && block.status === "error") ||
      (block.kind === "markdown" &&
        (block.notice === "error" ||
          block.notice === "scheduled" ||
          (final < 0 && block.notice === "warning"))) ||
      // What follows the final reply was not work towards it.
      (final >= 0 && index > final);
    (stays ? shown : work).push(block);
  });
  // Messages already have one disclosure. A second “Worked” row would
  // mislabel reports as tools and require two clicks for the same group.
  if (work.length && work.every((b) => b.kind === "tool" && b.exchange))
    return { work: [], shown: turn.blocks };
  return work.length > 0 ? { work, shown } : { work: [], shown: turn.blocks };
}

type Tool = Extract<TurnBlock, { kind: "tool" }>;

/** Codex uses exec for both scripts and other tools, including edits. */
export function isCommand(block: Tool) {
  return (
    ["shell", "local_shell", "exec_command", "Bash", "bash", "execute"].includes(block.name) ||
    (block.name === "exec" &&
      (block.summary === "Run a script" ||
        block.summary === "Write to a running command" ||
        block.command))
  );
}

function sameGroup(a: Tool, b: Tool) {
  if (a.exchange || b.exchange) return a.exchange === b.exchange && a.summary === b.summary;
  return isCommand(a) && isCommand(b);
}

/** Adjacent commands or messages to the same peer share a disclosure. Never bury a failure or group
 * across commentary, a file edit or a question. Keep IDs for Find. */
export function groupCommands(blocks: readonly TurnBlock[]) {
  const rows: (TurnBlock | { kind: "commands"; id: string; calls: Tool[] })[] = [];
  for (const block of blocks) {
    if (
      block.kind !== "tool" ||
      block.status === "error" ||
      !(block.exchange || isCommand(block))
    ) {
      rows.push(block);
      continue;
    }
    const last = rows.at(-1);
    if (last?.kind === "commands" && sameGroup(last.calls[0]!, block)) last.calls.push(block);
    else if (last?.kind === "tool" && last.status !== "error" && sameGroup(last, block))
      rows[rows.length - 1] = { kind: "commands", id: last.id, calls: [last, block] };
    else rows.push(block);
  }
  return rows;
}

/** Find counts turns, newest first. Prefer a visible answer to the same
 * words in its work. Only open tool output if the title didn't match. */
export function findInTurn(turn: SessionTurn, query: string, live: boolean) {
  const needle = query.trim().toLowerCase();
  if (!needle) return;
  const { work, shown } = foldTurn(turn, live);
  const matches = (block: TurnBlock) => blockSearchText(block).toLowerCase().includes(needle);
  const visible = shown.findLast(matches);
  const block = visible ?? work.findLast(matches);
  if (!block) return;
  return {
    id: block.id,
    folded: !visible,
    detail:
      block.kind === "tool" &&
      !`${block.name} ${block.summary}`.toLowerCase().includes(needle) &&
      Boolean(block.detail?.toLowerCase().includes(needle)),
  };
}

const two = (value: number) => String(value).padStart(2, "0");

/** "42s", "1m 05s", "24 min", "1h 05m"; nothing under a second. */
export function formatDuration(milliseconds: number): string | undefined {
  const seconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  if (seconds < 1) return undefined;
  if (minutes >= 60)
    return `${Math.floor(minutes / 60)}h ${two(minutes % 60)}m${seconds % 60 ? " " + two(seconds % 60) + "s" : ""}`;
  if (minutes >= 10 && seconds % 60 === 0) return `${minutes} min`;
  if (minutes >= 1) return `${minutes}m ${two(seconds % 60)}s`;
  return `${seconds}s`;
}

/** "Worked for 1m 05s · 3 tool calls"; a turn under a second shows no time. */
export function formatWorked(durationMs: number, toolCalls: number): string {
  const took = formatDuration(durationMs);
  const calls = toolCalls > 0 ? ` · ${toolCalls} tool ${toolCalls === 1 ? "call" : "calls"}` : "";
  return `${took ? `Worked for ${took}` : "Worked"}${calls}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A turn's age, as classic Med words it: "just now", "27 min ago", "2 hr ago", "3 days ago". */
export function relativeTime(timestamp: number, now: number): string {
  const elapsed = now - timestamp;
  const distance = Math.abs(elapsed);
  if (distance < MINUTE) return "just now";
  const [size, label]: [number, string] =
    distance < HOUR
      ? [MINUTE, "min"]
      : distance < DAY
        ? [HOUR, "hr"]
        : distance < 30 * DAY
          ? [DAY, "day"]
          : distance < 365 * DAY
            ? [30 * DAY, "mo"]
            : [365 * DAY, "yr"];
  const count = Math.floor(distance / size);
  const unit = label === "day" && count !== 1 ? "days" : label;
  return elapsed < 0 ? `in ${count} ${unit}` : `${count} ${unit} ago`;
}

/** Brackets follow the conversation, skipping rows that only describe work.
 * Braces follow just the reader's prompts. The starting index is inclusive. */
export function messageStep(
  turns: readonly SessionTurn[],
  start: number,
  direction: 1 | -1,
  prompts: boolean,
) {
  for (let at = start; at >= 0 && at < turns.length; at += direction) {
    const turn = turns[at]!;
    if (
      turn.role === "user" ||
      (!prompts && (replyIndex(turn) >= 0 || turn.blocks.some((b) => b.kind === "review-card")))
    )
      return turn.id;
  }
}

/** Pending prompts can follow the reply still being written. */
export function liveAssistant(store: StreamStoreState) {
  if (store.status !== "streaming") return undefined;
  for (let index = store.turns.length - 1; index >= 0; index--) {
    const turn = store.turns[index]!;
    if (turn.role === "assistant") return turn.id;
    if (!turn.delivery?.waits && !turn.delivery?.failed) return undefined;
  }
}

/** A completed reply can name files it just created. Stream chunks,
 * inbox echoes and loading earlier history do not change this key. */
export function lastReply(store: StreamStoreState, running = liveAssistant(store)) {
  return store.turns.findLast(
    (turn) => turn.role === "assistant" && turn.id !== running && replyIndex(turn) >= 0,
  )?.id;
}
