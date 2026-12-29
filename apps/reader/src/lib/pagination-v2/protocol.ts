import type { PaginationChapterDiagnostics } from "./shared/types";
import type {
  Block,
  ChapterColumnLayout,
  ContentAnchor,
  PaginationConfig,
  ResolvedSpread,
  SpreadConfig,
  SpreadIntent,
} from "./types";

export const PAGINATION_WORKER_FONTS_READY_MARK = "pagination-worker-fonts-ready";

// ---------------------------------------------------------------------------
// Commands (main thread → worker)
// ---------------------------------------------------------------------------

export interface InitCommand {
  type: "init";
  totalChapters: number;
  paginationConfig: PaginationConfig;
  spreadConfig: SpreadConfig;
  intent?: SpreadIntent;
  initialChapterIndex: number;
  initialChapterProgress?: number;
  initialAnchor?: ContentAnchor;
  initialHighlightId?: string;
  initialSearch?: Pick<GoToTextOffsetCommand, "offset" | "blockStarts">;
  /** Local place before a handoff. Legacy percentages need a Back anchor. */
  previousPlace?: { chapterIndex: number; progress: number; anchor?: ContentAnchor };
  // First chapter's blocks are included so the engine is immediately live.
  firstChapterBlocks: Block[];
}

export interface AddChapterCommand {
  type: "addChapter";
  chapterIndex: number;
  blocks: Block[];
}

export interface UpdateChapterCommand {
  type: "updateChapter";
  chapterIndex: number;
  blocks: Block[];
}

export interface UpdatePaginationConfigCommand {
  type: "updatePaginationConfig";
  paginationConfig: PaginationConfig;
}

export interface UpdateSpreadConfigCommand {
  type: "updateSpreadConfig";
  spreadConfig: SpreadConfig;
}

export interface NextSpreadCommand {
  type: "nextSpread";
  intent: SpreadIntent;
}

export interface PrevSpreadCommand {
  type: "prevSpread";
  intent: SpreadIntent;
}

export interface GoToPageCommand {
  type: "goToPage";
  page: number;
  intent: SpreadIntent;
}

export interface GoToAnchorCommand {
  type: "goToAnchor";
  anchor: ContentAnchor;
  intent: SpreadIntent;
}

export interface GoToChapterCommand {
  type: "goToChapter";
  chapterIndex: number;
  intent: SpreadIntent;
}

export interface GoToTargetCommand {
  type: "goToTarget";
  chapterIndex: number;
  targetId: string;
  targetKind?: "element" | "highlight";
  intent: SpreadIntent;
}

/**
 * Opens the page that holds a canonical text offset, the coordinates search
 * and highlights use. The engine resolves the offset against the chapter's
 * current runs, so it lands right after any relayout.
 */
export interface GoToTextOffsetCommand {
  type: "goToTextOffset";
  chapterIndex: number;
  blockStarts: [string, number][];
  offset: number;
  intent: SpreadIntent;
}

export interface LocateAnchorsCommand {
  type: "locateAnchors";
  scope: string;
  anchors: { id: string; anchor: ContentAnchor }[];
  requestId: number;
}

/**
 * Places canonical text offsets, the coordinates highlights and search use,
 * on pages. Each chapter sends its block starts, since the engine has the
 * blocks but not the canonical text.
 */
export interface LocateTextOffsetsCommand {
  type: "locateTextOffsets";
  scope: string;
  requestId: number;
  chapters: {
    chapterIndex: number;
    blockStarts: [string, number][];
    offsets: { id: string; offset: number }[];
  }[];
}

/** Where a text offset sits: its anchor and global page, once laid out. */
export interface TextOffsetLocation {
  anchor: ContentAnchor;
  /** The page in the book; it counts only the chapters laid out so far. */
  page: number | null;
  /** The page in its chapter, from 1, which earlier chapters do not move. */
  pageInChapter: number | null;
}

/**
 * Keeps one chapter's scroll column published (prototype scroll mode). The
 * worker sends the column now and again after each relayout of that chapter.
 * A null chapter stops the updates.
 */
export interface SetScrollChapterCommand {
  type: "setScrollChapter";
  chapterIndex: number | null;
}

export type PaginationCommand =
  | LocateAnchorsCommand
  | LocateTextOffsetsCommand
  | SetScrollChapterCommand
  | InitCommand
  | AddChapterCommand
  | UpdateChapterCommand
  | UpdatePaginationConfigCommand
  | UpdateSpreadConfigCommand
  | NextSpreadCommand
  | PrevSpreadCommand
  | GoToPageCommand
  | GoToAnchorCommand
  | GoToChapterCommand
  | GoToTargetCommand
  | GoToTextOffsetCommand;

interface PaginationEventMetadata {
  intent: SpreadIntent;
}

interface SpreadWindowEventMetadata {
  anchor: ContentAnchor;
  spread: ResolvedSpread;
  previousSpread: ResolvedSpread | null;
  nextSpread: ResolvedSpread | null;
}

/**
 * Separates worker engine execution from total worker pipeline time. The
 * remaining time includes font waits, scheduler yields, and waits for chapter
 * input from the main thread.
 */
export interface WorkerTiming {
  activeMs: number;
  elapsedMs: number;
  /** Absolute monotonic timestamp taken immediately before postMessage. */
  postedAtEpochMs: number;
}

// ---------------------------------------------------------------------------
// Events (worker → main thread)
// All events carry the `epoch` so the hook can discard stale responses.
// ---------------------------------------------------------------------------

export interface PartialReadyEvent extends PaginationEventMetadata, SpreadWindowEventMetadata {
  type: "partialReady";
  epoch: number;
  chapterDiagnostics: PaginationChapterDiagnostics | null;
  workerTiming?: WorkerTiming;
}

export interface ReadyEvent extends PaginationEventMetadata, SpreadWindowEventMetadata {
  type: "ready";
  previousAnchor?: ContentAnchor;
  epoch: number;
  chapterDiagnostics: PaginationChapterDiagnostics[];
  workerTiming?: WorkerTiming;
}

export interface ProgressEvent extends PaginationEventMetadata {
  type: "progress";
  epoch: number;
  chaptersCompleted: number;
  totalChapters: number;
  currentPage: number;
  totalPages: number;
  currentSpread: number;
  totalSpreads: number;
  chapterDiagnostics: PaginationChapterDiagnostics | null;
}

export interface PageContentEvent extends PaginationEventMetadata, SpreadWindowEventMetadata {
  type: "pageContent";
  epoch: number;
}

export interface PageUnavailableEvent extends PaginationEventMetadata {
  type: "pageUnavailable";
  epoch: number;
}

export interface ChapterUnavailableEvent extends PaginationEventMetadata {
  type: "chapterUnavailable";
  epoch: number;
  chapterIndex: number;
}

export interface ChapterColumnEvent {
  type: "chapterColumn";
  epoch: number;
  column: ChapterColumnLayout;
}

export interface ErrorEvent extends PaginationEventMetadata {
  type: "error";
  message: string;
}

export interface TraceEvent {
  type: "trace";
  name: "worker-fonts-ready" | "publisher-fonts-ready";
}

export type PaginationEvent =
  | {
      type: "anchorsLocated";
      scope: string;
      requestId: number;
      pages: Record<string, number | null>;
    }
  | {
      type: "textOffsetsLocated";
      scope: string;
      requestId: number;
      locations: Record<string, TextOffsetLocation | null>;
    }
  | PartialReadyEvent
  | ReadyEvent
  | ProgressEvent
  | PageContentEvent
  | PageUnavailableEvent
  | ChapterUnavailableEvent
  | ChapterColumnEvent
  | ErrorEvent
  | TraceEvent;

// ---------------------------------------------------------------------------
// App-lifetime worker transport
// ---------------------------------------------------------------------------

/**
 * The worker outlives Reader routes, so each command carries the generation of
 * the active book session. A cancel releases the current engine state without
 * terminating the worker or unloading its built-in fonts. Loading fonts
 * belongs to no session: it readies the reading font before a book opens.
 */
export type PaginationWorkerMessage =
  | {
      type: "command";
      sessionGeneration: number;
      command: PaginationCommand;
    }
  | {
      type: "cancel";
      sessionGeneration: number;
    }
  | {
      type: "loadFonts";
      /** CSS font-family lists, such as the reading font's. */
      fontFamilies: string[];
    };

/**
 * A null generation is reserved for worker-lifetime events, such as built-in
 * font readiness. Book-specific events always use their session generation.
 */
export interface PaginationWorkerEventMessage {
  sessionGeneration: number | null;
  event: PaginationEvent;
}
