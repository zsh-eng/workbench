import type { SpreadIntent } from "@/lib/pagination-v2";
import type { ReaderJumpHistory, ReaderVisit } from "./jump-history";

/** Transient state follows confirmed locations. A later linear move can
 * truncate Forward, so keep the destination itself, never just its slot. */
export interface ReturnTrail {
  turns: number;
  jumps: number;
  /** A linear turn changes the current history entry, but keeps the Undo offer. */
  handoff?: boolean;
  ribbon?: { visit: ReaderVisit; until: number };
}
export const quietTrail: ReturnTrail = { turns: 0, jumps: 0 };

export function advanceTrail(
  state: ReturnTrail,
  before: ReaderJumpHistory,
  after: ReaderJumpHistory,
  intent: SpreadIntent,
  steps = 1,
): ReturnTrail {
  if (before === after) return state;
  if (intent.kind === "linear") {
    if (steps <= 0) return state;
    const turns = state.turns + steps;
    return {
      ...state,
      turns,
      ribbon: state.ribbon && turns < state.ribbon.until ? state.ribbon : undefined,
    };
  }
  if (intent.kind !== "jump" && intent.kind !== "history") return state;
  const current = before.entries[before.cursor];
  const grouped =
    intent.kind === "jump" &&
    before.cursor === after.cursor &&
    before.entries[0] === after.entries[0];
  const visit = grouped ? state.ribbon?.visit : current;
  return {
    turns: state.turns,
    jumps: state.jumps + 1,
    handoff: intent.kind === "jump" && intent.source === "handoff",
    ribbon: visit ? { visit, until: state.turns + 2 } : undefined,
  };
}
