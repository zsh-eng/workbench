import { sameReaderAnchor } from "@/lib/reader-anchor";
export { sameReaderAnchor };
import type { ContentAnchor, SpreadIntent } from "@/lib/pagination-v2";

export const READER_HISTORY_LIMIT = 30;
export type ReaderVisitKind = "normal" | Extract<SpreadIntent, { kind: "jump" }>["source"];
export interface ReaderVisit {
  kind: ReaderVisitKind;
  anchor: ContentAnchor;
  /**
   * The line at the top of a scroll view. A page's own anchor is a line
   * from its middle, and a page opens at its top; this line opens where it
   * is, even when it is a page's anchor.
   */
  exact?: true;
}
export interface ReaderJumpHistory {
  /** Until the worker has paginated this older, percentage-only place. */
  pendingOrigin?: { chapterIndex: number; progress: number };
  entries: ReaderVisit[];
  cursor: number;
}
export const EMPTY_READER_HISTORY: ReaderJumpHistory = {
  entries: [],
  cursor: -1,
};

function visit(kind: ReaderVisitKind, anchor: ContentAnchor, exact: boolean): ReaderVisit {
  return exact ? { kind, anchor, exact: true } : { kind, anchor };
}

/** The intent that returns to a visit. */
export function historyIntent(
  entry: ReaderVisit,
  targetIndex: number,
): Extract<SpreadIntent, { kind: "history" }> {
  return entry.exact
    ? { kind: "history", targetIndex, exact: true }
    : { kind: "history", targetIndex };
}

/** Owns the active trail. Only confirmed locations enter history; previews and
 * relayout events cannot consume entries or erase the Forward branch.
 * Movement kinds group consecutive destinations. Back/Forward end grouping.
 */
export class ReaderJumpHistoryController {
  private state: ReaderJumpHistory;
  private mergeKind: ReaderVisitKind | null;

  constructor(initial: ReaderJumpHistory = EMPTY_READER_HISTORY) {
    this.state = initial;
    this.mergeKind = initial.entries[initial.cursor]?.kind === "normal" ? "normal" : null;
  }

  getSnapshot = (): ReaderJumpHistory => this.state;

  endGroup = (): void => {
    this.mergeKind = null;
  };

  /** Restore the pre-handoff place if the local trail was evicted. */
  prependOrigin(anchor: ContentAnchor): ReaderJumpHistory {
    const { entries, cursor } = this.state;
    if (
      !anchor.blockId ||
      entries.length >= READER_HISTORY_LIMIT ||
      entries[0]?.kind !== "handoff" ||
      sameReaderAnchor(entries[0].anchor, anchor)
    ) {
      if (this.state.pendingOrigin) this.state = { entries, cursor };
      return this.state;
    }
    this.state = { entries: [visit("normal", anchor, false), ...entries], cursor: cursor + 1 };
    return this.state;
  }

  getReturnTarget(direction: "back" | "forward") {
    const targetIndex = this.state.cursor + (direction === "back" ? -1 : 1);
    const entry = this.state.entries[targetIndex];
    if (!entry) return null;
    return {
      anchor: entry.anchor,
      intent: historyIntent(entry, targetIndex),
    };
  }

  record = (
    anchor: ContentAnchor,
    intent: SpreadIntent,
    exact = false,
    pendingOrigin?: ReaderJumpHistory["pendingOrigin"],
  ): ReaderJumpHistory => {
    if (intent.kind === "preview") return this.state;

    if (intent.kind === "history") {
      const target = this.state.entries[intent.targetIndex];
      if (!target || !sameReaderAnchor(target.anchor, anchor)) return this.state;
      this.endGroup();
      if (this.state.cursor !== intent.targetIndex) {
        this.state = { ...this.state, cursor: intent.targetIndex };
      }
      return this.state;
    }

    const current = this.state.entries[this.state.cursor];
    if (!current) {
      const kind = intent.kind === "jump" ? intent.source : "normal";
      this.state = {
        entries: [visit(kind, anchor, exact)],
        cursor: 0,
        ...(pendingOrigin && kind === "handoff" ? { pendingOrigin } : {}),
      };
      this.mergeKind = kind;
      return this.state;
    }
    if (intent.kind === "replace" || intent.kind === "restore") return this.state;

    const kind = intent.kind === "linear" ? "normal" : intent.source;
    if (sameReaderAnchor(current.anchor, anchor)) {
      if (kind !== current.kind) this.endGroup();
      return this.state;
    }

    const entries = this.state.entries.slice(0, this.state.cursor + 1);
    const canMerge =
      this.state.cursor === this.state.entries.length - 1 &&
      (kind === "normal" || this.mergeKind === kind) &&
      current.kind === kind &&
      kind !== "internal-link" &&
      kind !== "handoff";
    if (canMerge) entries[entries.length - 1] = visit(kind, anchor, exact);
    else entries.push(visit(kind, anchor, exact));

    const bounded = entries.slice(-READER_HISTORY_LIMIT);
    this.state = {
      entries: bounded,
      cursor: bounded.length - 1,
      ...(this.state.pendingOrigin && bounded[0] === this.state.entries[0]
        ? { pendingOrigin: this.state.pendingOrigin }
        : {}),
    };
    this.mergeKind = kind;
    return this.state;
  };
}
