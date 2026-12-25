import {
  computeKeyboardDockLift,
  useInteractiveKeyboardDismiss,
  useKeyboardPinnedScroll,
} from "@workbench/elements/keyboard";
import { SPRINGS, springTransition } from "@workbench/elements/spring";
import {
  animateMessageSend,
  animateStreamInsert,
  useStickyHeader,
  useSwipeAction,
  useSwipeBack,
  type MessageSendOrigin,
} from "@workbench/elements/stream-motion";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "motion/react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  Copy,
  CornerUpLeft,
  Pencil,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { InkStrokes } from "@/components/InkStrokes";
import { useLiftMenu, type LiftMenuItem } from "@/components/ui/lift-menu";
import { showLiftToast } from "@/components/ui/lift-toast";
import { useSmoothKeyboard } from "@/hooks/use-smooth-keyboard";
import { hapticTick } from "@/lib/haptics";
import type { HighlightColor } from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";
import type { AnnotationColor, Highlight } from "@/types/highlight";
import type { NoteAnchor, NoteTarget } from "@/types/note";
import type { NotebookEntryRef } from "./hooks/use-notebook-deletion";
import { highlightNoteTarget } from "./note-locations";

export interface StreamNotebookEntry {
  id: string;
  kind: "note" | "bookmark" | "highlight";
  text: string;
  location: { page: number; chapter: string };
  chapterIndex: number;
  offset: number;
  createdAt: number;
  updatedAt: number;
  quote?: { selectedText: string; color: AnnotationColor };
  highlight?: Highlight;
  highlightId?: string;
  anchor?: NoteAnchor;
  replyToNoteId?: string;
  replyPreview?: string;
  replyToPage?: number;
}

type StreamOrder = "time" | "chapter";
type KindFilter = "all" | "notes" | "highlights";

type StreamRow =
  | {
      kind: "header";
      key: string;
      sectionKey: string;
      label: string;
      chapterIndex?: number;
    }
  | {
      kind: "entry";
      key: string;
      sectionKey: string;
      sectionLabel: string;
      entry: StreamNotebookEntry;
    };

const EASE = [0.22, 1, 0.36, 1] as const;
const EASE_SHEET = [0.32, 0.72, 0, 1] as const;
const PUSH_TRANSITION = { duration: 0.42, ease: EASE_SHEET };
const SPRING_SNAP = {
  type: "spring" as const,
  stiffness: 460,
  damping: 34,
  mass: 0.85,
};
const SEND_BUTTON_SPRING = springTransition(SPRINGS.sendButton);
/**
 * Render up to 300 rows in direct native flow so flick-scrolling UP from the
 * bottom runs 100% on the GPU compositor (0 DOM mounts, 0 ResizeObserver
 * height jumps, 0 scrollTop adjustments). Switch to `@tanstack/react-virtual`
 * automatically for extreme 300+ row streams.
 */
const VIRTUALIZE_THRESHOLD = 300;
/** Max multiline textarea viewport height (exact 6 lines × 20px inside 10px pill padding = 140px). */
const MAX_TEXTAREA_HEIGHT = 120;
const FALLBACK_KEYBOARD_HEIGHT = 302;

/**
 * Telegram-iOS Liquid Glass surface tokens: ultra-low outer shadow opacity
 * paired with a crisp inner specular rim highlight so floating controls lift
 * cleanly over scrolling cards without heavy borders or muddy drop shadows.
 */
const GLASS_SURFACE =
  "bg-background/80 backdrop-blur-2xl backdrop-saturate-150 " +
  "shadow-[inset_0_0.5px_0_rgba(255,255,255,0.92),inset_0_0_0_0.5px_rgba(255,255,255,0.48),0_0_0_0.5px_rgba(16,15,15,0.065),0_4px_24px_rgba(16,15,15,0.045),0_1px_2px_rgba(16,15,15,0.025)] " +
  "dark:bg-[color-mix(in_srgb,color-mix(in_srgb,var(--card)_84%,white_16%)_84%,transparent)] dark:backdrop-saturate-150 " +
  "dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.22),inset_0_0_0_0.5px_rgba(255,255,255,0.12),0_0_0_0.5px_rgba(0,0,0,0.5),0_6px_28px_rgba(0,0,0,0.32)]";

const GLASS_POPOVER =
  "bg-background/92 backdrop-blur-2xl backdrop-saturate-150 " +
  "shadow-[inset_0_0.5px_0_rgba(255,255,255,0.95),0_0_0_0.5px_rgba(16,15,15,0.075),0_12px_36px_-8px_rgba(16,15,15,0.12),0_2px_6px_rgba(16,15,15,0.04)] " +
  "dark:bg-[color-mix(in_srgb,color-mix(in_srgb,var(--card)_86%,white_14%)_92%,transparent)] " +
  "dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.2),inset_0_0_0_0.5px_rgba(255,255,255,0.1),0_0_0_0.5px_rgba(0,0,0,0.55),0_16px_40px_-8px_rgba(0,0,0,0.52)]";

/** Floating sticky header pill (backdrop-blur over scrolling cards). */
const PILL_CLASS =
  "rounded-full bg-background/94 px-3 py-[3px] text-[11px] font-medium tracking-[0.01em] text-muted-foreground backdrop-blur-xl shadow-[inset_0_0.5px_0_rgba(255,255,255,0.9),0_0_0_0.5px_rgba(16,15,15,0.065),0_2px_10px_rgba(16,15,15,0.05)] dark:bg-[color-mix(in_srgb,var(--card)_86%,white_14%)]/94 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.18),0_2px_12px_rgba(0,0,0,0.34)]";

/** Inline section pill inside the scroll stream (no backdrop-filter -> 0 GPU readback passes while flicking). */
const INLINE_PILL_CLASS =
  "rounded-full bg-background/95 px-3 py-[3px] text-[11px] font-medium tracking-[0.01em] text-muted-foreground shadow-[inset_0_0.5px_0_rgba(255,255,255,0.9),0_0_0_0.5px_rgba(16,15,15,0.065),0_1px_4px_rgba(16,15,15,0.04)] dark:bg-[color-mix(in_srgb,var(--card)_86%,white_14%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.14),0_1px_4px_rgba(0,0,0,0.28)]";

function inkColorVar(color: AnnotationColor | undefined): string {
  if (!color || color === "invisible") return "var(--muted-foreground)";
  return `var(--${color}-secondary)`;
}

function daySectionKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayGroupLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

function compactTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) return "now";
  if (diffMs < 3_600_000) return `${Math.round(diffMs / 60_000)}m`;
  const date = new Date(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function estimateRowHeight(row: StreamRow): number {
  if (row.kind === "header") return 34;
  const { quote, text, replyToNoteId } = row.entry;
  if (!quote) {
    const lines = Math.max(1, Math.ceil((text.length + 14) / 38));
    const replyHead = replyToNoteId ? 48 : 0;
    return 24 + replyHead + lines * 22 + 8;
  }
  const quoteLines = Math.max(
    1,
    Math.ceil(quote.selectedText.length / 42) +
      (quote.selectedText.split("\n").length - 1),
  );
  const noteLines = text ? Math.max(1, Math.ceil(text.length / 44)) : 0;
  return 56 + quoteLines * 22 + (noteLines ? 12 + noteLines * 21 : 0) + 8;
}

export interface MobileStreamNotebookProps {
  open: boolean;
  onClose: () => void;
  entries: StreamNotebookEntry[];
  currentPage: number;
  currentChapterIndex: number;
  draft: string;
  composeDraft: string;
  target: NoteTarget | undefined;
  editingId: string | undefined;
  ready: boolean;
  saving: boolean;
  error: string;
  restoredEntries: RefObject<Set<string>>;
  captureCurrentTarget: () => NoteTarget | null;
  onDraftChange: (content: string, target: NoteTarget) => void;
  onStartEdit: (noteId: string) => Promise<boolean>;
  onCancelEdit: () => Promise<void>;
  onSend: (onSaved?: (noteId: string) => void) => Promise<boolean>;
  onDelete: (entry: NotebookEntryRef) => Promise<boolean>;
  onVisit: (page: number) => void;
  onVisitHighlight: (highlight: Highlight) => void;
  onClearQuote: () => void;
}

/**
 * Production mobile Notebook: full-screen pushed Telegram-inspired literary
 * stream powered by `@workbench/elements` headless primitives.
 */
export function MobileStreamNotebook({
  open,
  onClose,
  entries,
  currentPage,
  currentChapterIndex,
  draft,
  composeDraft,
  target,
  editingId,
  ready,
  saving,
  error,
  restoredEntries,
  captureCurrentTarget,
  onDraftChange,
  onStartEdit,
  onCancelEdit,
  onSend,
  onDelete,
  onVisit,
  onVisitHighlight,
  onClearQuote,
}: MobileStreamNotebookProps) {
  const reduced = Boolean(useReducedMotion());
  const [mounted, setMounted] = useState(open);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 390,
  );
  const [order, setOrder] = useState<StreamOrder>("time");
  const [kind, setKind] = useState<KindFilter>("all");
  const kindRef = useRef(kind);
  kindRef.current = kind;
  const [inkFilter, setInkFilter] = useState<HighlightColor | null>(null);
  const inkFilterRef = useRef(inkFilter);
  inkFilterRef.current = inkFilter;
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    entry: StreamNotebookEntry;
    x: number;
    y: number;
  } | null>(null);
  const [typing, setTyping] = useState(false);
  const typingRef = useRef(typing);
  typingRef.current = typing;
  const [editedIds, setEditedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [justSentId, setJustSentId] = useState<string | null>(null);
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [restoredIds, setRestoredIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null);
  const [reflowing, setReflowing] = useState(false);
  const [composerHeight, setComposerHeight] = useState(72);
  const [safeBottomPx, setSafeBottomPx] = useState(14);
  const [notebookEl, setNotebookEl] = useState<HTMLElement | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const composerPillRef = useRef<HTMLDivElement>(null);
  const floatingHeaderWrapRef = useRef<HTMLDivElement>(null);
  const floatingHeaderTextRef = useRef<HTMLSpanElement>(null);
  const scrolledAwayRef = useRef(false);
  const setScrollAwayVisRef = useRef<((shown: boolean) => void) | null>(null);
  const setScrolledAway = useCallback((shown: boolean) => {
    if (shown === scrolledAwayRef.current) return;
    scrolledAwayRef.current = shown;
    setScrollAwayVisRef.current?.(shown);
  }, []);

  const prevComposerHeightRef = useRef(72);
  const lastMeasuredComposerRef = useRef(72);
  const preResizeScrollTopRef = useRef<number | null>(null);
  const pendingNoteJumpRef = useRef<(() => void) | null>(null);
  const headerScrollRafRef = useRef<number>(0);
  const reflowTimerRef = useRef<number>(0);
  const restoreClearTimerRef = useRef<number>(0);
  const focusNoteTimerRef = useRef<number>(0);
  const justSentTimerRef = useRef<number>(0);
  const sendPinUntilRef = useRef(0);
  const sendOriginRef = useRef<MessageSendOrigin | null>(null);
  const sendWasAtBottomRef = useRef(false);
  const animatedSentIdRef = useRef<string | null>(null);
  const initAnchorUntilRef = useRef(0);
  const hideFloatingHeaderRef = useRef<() => void>(() => {});
  const kbYRef = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const composeDraftRef = useRef(composeDraft);
  composeDraftRef.current = composeDraft;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const computeDockLift = useCallback(
    (keyboardHeight: number) =>
      computeKeyboardDockLift(
        keyboardHeight,
        FALLBACK_KEYBOARD_HEIGHT,
        safeBottomPx,
      ),
    [safeBottomPx],
  );

  // Shared headless FLIP keyboard-pinned scroll lockstep (@workbench/elements/keyboard)
  const pinnedScroll = useKeyboardPinnedScroll({
    scrollerRef: scroller,
    trackRef,
    computeDockLift,
    getKeyboardHeight: () => kbYRef.current,
    onScrollTopAdjusted: (delta) => {
      if (preResizeScrollTopRef.current !== null) {
        preResizeScrollTopRef.current = Math.max(
          0,
          preResizeScrollTopRef.current + delta,
        );
      }
    },
    onDismissStart: () => {
      sendPinUntilRef.current = 0;
      hideFloatingHeaderRef.current();
    },
    onDismissEnd: () => {
      if (document.activeElement !== inputRef.current) {
        setTyping(false);
      }
      hideFloatingHeaderRef.current();
      const pendingJump = pendingNoteJumpRef.current;
      if (pendingJump) {
        pendingNoteJumpRef.current = null;
        requestAnimationFrame(pendingJump);
      }
    },
  });

  const handleKeyboardStart = useCallback(
    (targetHeight: number) => {
      if (targetHeight > 0) pendingNoteJumpRef.current = null;
      pinnedScroll.handleKeyboardStart(targetHeight);
    },
    [pinnedScroll],
  );

  const {
    kbY,
    animateTo: animateKeyboardTo,
    stop: stopKeyboardAnim,
    setHeight: setKeyboardHeight,
    getHeight: getKeyboardHeight,
  } = useSmoothKeyboard({
    container: notebookEl,
    simulated: false,
    reducedMotion: reduced,
    onTransitionStart: handleKeyboardStart,
    onTransitionEnd: pinnedScroll.handleKeyboardEnd,
  });

  useEffect(() => {
    return kbY.on("change", (value) => {
      kbYRef.current = value;
      pinnedScroll.syncTrackTransform(value);
    });
  }, [kbY, pinnedScroll]);

  const dockY = useTransform(kbY, (value) => -computeDockLift(value));

  const openKeyboard = useCallback(() => {
    setMenuOpen(false);
    setContextMenu(null);
    setTyping(true);
  }, []);

  const closeKeyboard = useCallback(() => {
    setTyping(false);
    inputRef.current?.blur();
  }, []);

  // Push progress: 0 = Book visible, 1 = Notebook pushed full-screen.
  const progress = useMotionValue(open ? 1 : 0);
  const progressAnimRef = useRef<{ stop: () => void } | null>(null);
  const width = viewportWidth || 390;
  const notebookX = useTransform(progress, (value) => (1 - value) * width);
  const scrimOpacity = useTransform(progress, (value) => value * 0.14);
  const edgeShadowOpacity = useTransform(
    progress,
    [0, 0.08, 0.94, 1],
    [0, 1, 1, 0],
  );

  const animateProgress = useCallback(
    (targetProgress: number, onComplete?: () => void) => {
      progressAnimRef.current?.stop();
      if (reduced) {
        progress.set(targetProgress);
        onComplete?.();
        return;
      }
      progressAnimRef.current = animate(progress, targetProgress, {
        ...PUSH_TRANSITION,
        onComplete,
      });
    },
    [progress, reduced],
  );

  // Sync open prop → mount + push/pop animation.
  if (open && !mounted) {
    setMounted(true);
  }

  const prevOpenRef = useRef(open);
  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open) {
      if (!wasOpen) {
        initAnchorUntilRef.current = performance.now() + 260;
      }
      animateProgress(1);
      return;
    }
    if (wasOpen) {
      pendingNoteJumpRef.current = null;
      closeKeyboard();
      setMenuOpen(false);
      setContextMenu(null);
      animateProgress(0, () => {
        pinnedScroll.reset();
        scrolledAwayRef.current = false;
        kbYRef.current = 0;
        setKeyboardHeight(0);
        setMounted(false);
      });
    }
  }, [open, animateProgress, closeKeyboard, pinnedScroll, setKeyboardHeight]);

  // Trigger a brief GPU sibling-reflow window only during Delete / Undo.
  const triggerReflow = useCallback(() => {
    if (reduced) return;
    window.clearTimeout(reflowTimerRef.current);
    setReflowing(true);
    reflowTimerRef.current = window.setTimeout(() => {
      setReflowing(false);
    }, 300);
  }, [reduced]);

  useEffect(
    () => () => {
      progressAnimRef.current?.stop();
      window.clearTimeout(reflowTimerRef.current);
      window.clearTimeout(restoreClearTimerRef.current);
      window.clearTimeout(focusNoteTimerRef.current);
      window.clearTimeout(justSentTimerRef.current);
      cancelAnimationFrame(headerScrollRafRef.current);
    },
    [],
  );

  // O(1) lookup for live parent edits, deleted-parent fallback, and edit banner.
  const entryById = useMemo(
    () => new Map(entries.map((entry) => [entry.id, entry])),
    [entries],
  );
  const entryByIdRef = useRef(entryById);
  entryByIdRef.current = entryById;

  const editingEntry = useMemo(
    () => (editingId ? entryById.get(editingId) : undefined),
    [editingId, entryById],
  );

  // Detect entries restored via UndoToast so they bloom back in cleanly.
  useLayoutEffect(() => {
    const restoredSet = restoredEntries.current;
    if (!restoredSet || restoredSet.size === 0) return;
    const newlyRestored: string[] = [];
    for (const entry of entries) {
      if (restoredSet.has(entry.id)) {
        newlyRestored.push(entry.id);
        restoredSet.delete(entry.id);
      }
    }
    if (!newlyRestored.length) return;
    triggerReflow();
    setRestoredIds(new Set(newlyRestored));
    window.clearTimeout(restoreClearTimerRef.current);
    restoreClearTimerRef.current = window.setTimeout(() => {
      setRestoredIds(new Set());
    }, 900);
  }, [entries, restoredEntries, triggerReflow]);

  // Filtered and ordered entries
  const visibleEntries = useMemo(() => {
    const filtered = entries.filter((entry) => {
      if (kind === "notes" && entry.kind === "highlight") return false;
      if (kind === "highlights" && !entry.quote) return false;
      if (inkFilter && entry.quote?.color !== inkFilter) return false;
      return true;
    });
    if (order === "chapter") {
      return [...filtered].sort(
        (a, b) =>
          a.chapterIndex - b.chapterIndex ||
          a.offset - b.offset ||
          a.createdAt - b.createdAt ||
          a.id.localeCompare(b.id),
      );
    }
    return [...filtered].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
  }, [entries, kind, inkFilter, order]);

  // Flat stream rows of inline section headers + entries
  const rows = useMemo<StreamRow[]>(() => {
    const out: StreamRow[] = [];
    let currentSection = "";
    let label = "";
    for (const entry of visibleEntries) {
      const sectionKey =
        order === "chapter"
          ? `ch:${entry.chapterIndex}`
          : daySectionKey(entry.createdAt);
      if (sectionKey !== currentSection) {
        currentSection = sectionKey;
        label =
          order === "chapter"
            ? entry.location.chapter
            : dayGroupLabel(entry.createdAt);
        out.push({
          kind: "header",
          key: `hdr:${order}:${sectionKey}:${out.length}`,
          sectionKey,
          label,
          chapterIndex: order === "chapter" ? entry.chapterIndex : undefined,
        });
      }
      out.push({
        kind: "entry",
        key: entry.id,
        sectionKey,
        sectionLabel: label,
        entry,
      });
    }
    return out;
  }, [visibleEntries, order]);

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const useVirtual = rows.length > VIRTUALIZE_THRESHOLD;
  const useVirtualRef = useRef(useVirtual);
  useVirtualRef.current = useVirtual;

  // oxlint-disable-next-line react/incompatible-library -- The virtualizer owns mutable scroll state. Keep it outside compiler memoization.
  const virtualizer = useVirtualizer({
    enabled: mounted && useVirtual,
    count: useVirtual ? rows.length : 0,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => estimateRowHeight(rows[index]!),
    getItemKey: (index) => rows[index]!.key,
    overscan: 8,
  });

  const totalVirtualHeight = useVirtual ? virtualizer.getTotalSize() : 0;

  // Shared headless Telegram-style sticky-fading Date / Chapter header
  const stickyHeader = useStickyHeader({
    scrollerRef: scroller,
    listContainerRef,
    wrapRef: floatingHeaderWrapRef,
    textRef: floatingHeaderTextRef,
    active: mounted,
    virtualized: useVirtual,
    getTopComp: pinnedScroll.getTopComp,
    resolveVirtualized: (stickyTrackY) => {
      const list = rowsRef.current;
      const vItems = virtualizer.getVirtualItems();
      if (vItems.length === 0) return null;
      let activeItem = vItems[0]!;
      for (const item of vItems) {
        if (item.end > stickyTrackY + 4) {
          activeItem = item;
          break;
        }
      }
      const activeRow = list[activeItem.index];
      if (!activeRow) return null;
      const label =
        activeRow.kind === "header" ? activeRow.label : activeRow.sectionLabel;
      let inlineHeaderVisible = false;
      let nextHeaderY: number | null = null;
      for (const item of vItems) {
        const row = list[item.index];
        if (!row || row.kind !== "header") continue;
        if (row.sectionKey === activeRow.sectionKey) {
          if (item.start >= stickyTrackY - 10) inlineHeaderVisible = true;
        } else if (item.start > stickyTrackY) {
          nextHeaderY = item.start;
          break;
        }
      }
      return { label, inlineHeaderVisible, nextHeaderY };
    },
    deps: [rows, viewportWidth],
  });
  hideFloatingHeaderRef.current = stickyHeader.hide;

  const scrollToBottom = useCallback(
    (smooth = false) => {
      const el = scroller.current;
      if (!el) return;
      if (useVirtualRef.current && !smooth && rowsRef.current.length > 0) {
        virtualizer.scrollToIndex(rowsRef.current.length - 1, {
          align: "end",
          behavior: "auto",
        });
      }
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth ? "smooth" : "instant",
      });
      setScrolledAway(false);
    },
    [virtualizer, setScrolledAway],
  );

  // Anchor at newest entry in Stream mode, or at the current chapter in By-chapter mode.
  useLayoutEffect(() => {
    if (!mounted) return;
    stickyHeader.resetInstant();
    if (order === "time") {
      initAnchorUntilRef.current = useVirtual ? performance.now() + 260 : 0;
      scrollToBottom(false);
      return;
    }
    initAnchorUntilRef.current = 0;
    const el = scroller.current;
    if (!el) return;
    const targetChapter =
      rowsRef.current.find(
        (r) =>
          r.kind === "header" &&
          r.chapterIndex !== undefined &&
          r.chapterIndex >= currentChapterIndex,
      ) ?? [...rowsRef.current].reverse().find((r) => r.kind === "header");
    if (targetChapter && targetChapter.kind === "header") {
      const rowIndex = rowsRef.current.indexOf(targetChapter);
      if (useVirtualRef.current && rowIndex > 0) {
        virtualizer.scrollToIndex(rowIndex, {
          align: "start",
          behavior: "auto",
        });
      } else if (!useVirtualRef.current && rowIndex > 0) {
        const heading = el.querySelector<HTMLElement>(
          `[data-inline-header="${CSS.escape(targetChapter.sectionKey)}"]`,
        );
        if (heading) {
          el.scrollTop = Math.max(0, heading.offsetTop);
        } else {
          el.scrollTo({ top: 0, behavior: "instant" });
        }
      } else {
        el.scrollTo({ top: 0, behavior: "instant" });
      }
    } else {
      el.scrollTo({ top: 0, behavior: "instant" });
    }
    setScrolledAway(false);
  }, [
    mounted,
    order,
    useVirtual,
    currentChapterIndex,
    scrollToBottom,
    setScrolledAway,
    stickyHeader,
    virtualizer,
  ]);

  // Keep bottom pinned during initial virtualized row measurement.
  useLayoutEffect(() => {
    if (!mounted || !useVirtual || order !== "time") return;
    if (performance.now() < initAnchorUntilRef.current) {
      const el = scroller.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [mounted, useVirtual, order, totalVirtualHeight]);

  // Derive floating Reply / Edit glass bar purely from durable draft/edit state.
  const isEditing = Boolean(editingId);
  const hasReplyTarget = Boolean(
    !isEditing &&
    target &&
    (target.kind === "highlight" ||
      target.kind === "selection" ||
      (target.kind === "page" && target.replyTo)),
  );
  const hasBanner = Boolean(isEditing || hasReplyTarget);
  const effectiveComposerHeight = composerHeight + (hasBanner ? 60 : 0);

  // Measure composer dock height & safe bottom inset.
  useLayoutEffect(() => {
    const node = composerDockRef.current;
    if (!mounted || !node) return;
    const measure = () => {
      const next = Math.ceil(node.offsetHeight);
      if (next > 0 && next !== lastMeasuredComposerRef.current) {
        if (preResizeScrollTopRef.current === null && scroller.current) {
          preResizeScrollTopRef.current = scroller.current.scrollTop;
        }
        lastMeasuredComposerRef.current = next;
        setComposerHeight(next);
      }
      const padBottom = parseFloat(getComputedStyle(node).paddingBottom);
      if (Number.isFinite(padBottom) && padBottom > 0) {
        setSafeBottomPx(Math.round(padBottom));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [mounted]);

  // Shift scrollTop synchronously by composer height delta right after paddingBottom commits.
  useLayoutEffect(() => {
    const prev = prevComposerHeightRef.current;
    prevComposerHeightRef.current = effectiveComposerHeight;
    const baseScrollTop = preResizeScrollTopRef.current;
    preResizeScrollTopRef.current = null;
    const delta = effectiveComposerHeight - prev;
    const el = scroller.current;
    if (!mounted || !el || delta === 0 || order !== "time") return;
    if (performance.now() < sendPinUntilRef.current) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    const origin = baseScrollTop ?? el.scrollTop;
    el.scrollTop = Math.max(0, origin + delta);
  }, [mounted, effectiveComposerHeight, order]);

  // Telegram outgoing message send flight: waits until the newly saved row
  // commits to the DOM after React Query invalidation, then launches it straight
  // out of the composer pill while lifting siblings upward in lockstep.
  useLayoutEffect(() => {
    if (!mounted || order !== "time" || !justSentId) return;
    if (animatedSentIdRef.current === justSentId) return;
    const el = scroller.current;
    if (!el) return;

    const cardEl = el.querySelector<HTMLElement>(
      `[data-stream-entry="${CSS.escape(justSentId)}"]`,
    );
    if (!cardEl) {
      // Wait for React Query to commit the newly created row (or virtualizer to mount it).
      if (
        useVirtualRef.current &&
        rowsRef.current.some(
          (r) => r.kind === "entry" && r.entry.id === justSentId,
        )
      ) {
        animatedSentIdRef.current = justSentId;
        const origin = sendOriginRef.current;
        sendOriginRef.current = null;
        sendWasAtBottomRef.current = false;
        const frame = requestAnimationFrame(() => {
          scrollToBottom(true);
          const node = scroller.current?.querySelector<HTMLElement>(
            `[data-stream-entry="${CSS.escape(justSentId)}"]`,
          );
          if (node) {
            animateMessageSend(node, origin, { reducedMotion: reduced });
          }
        });
        return () => cancelAnimationFrame(frame);
      }
      return;
    }

    animatedSentIdRef.current = justSentId;
    const origin = sendOriginRef.current;
    sendOriginRef.current = null;
    const wasAtBottom = sendWasAtBottomRef.current;
    sendWasAtBottomRef.current = false;

    if (wasAtBottom && !useVirtualRef.current) {
      el.scrollTop = el.scrollHeight;
      const rowEl = cardEl.closest<HTMLElement>("[data-entry-row]");
      const insertedH = rowEl ? rowEl.offsetHeight : cardEl.offsetHeight + 8;
      // Measure and launch the outgoing bubble BEFORE applying the parent
      // list lift so `getBoundingClientRect()` reads the true resting target.
      animateMessageSend(cardEl, origin, {
        reducedMotion: reduced,
        parentOffsetY: insertedH,
      });
      animateStreamInsert(listContainerRef.current, insertedH, {
        reducedMotion: reduced,
      });
      return;
    }

    const frame = requestAnimationFrame(() => {
      scrollToBottom(true);
      const node = scroller.current?.querySelector<HTMLElement>(
        `[data-stream-entry="${CSS.escape(justSentId)}"]`,
      );
      if (node) {
        animateMessageSend(node, origin, { reducedMotion: reduced });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [mounted, order, justSentId, rows, reduced, scrollToBottom]);

  // Auto-size textarea cleanly from 20px (1 line) up to MAX_TEXTAREA_HEIGHT (6 lines).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!mounted || !el) return;
    el.style.height = "20px";
    const natural = el.scrollHeight;
    const clamped = Math.min(Math.max(natural, 20), MAX_TEXTAREA_HEIGHT);
    el.style.height = `${clamped}px`;
    el.style.overflowY = natural > MAX_TEXTAREA_HEIGHT ? "auto" : "hidden";
  }, [draft, mounted, viewportWidth]);

  const handleScroll = useCallback(() => {
    cancelAnimationFrame(headerScrollRafRef.current);
    headerScrollRafRef.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      setScrolledAway(el.scrollHeight - el.scrollTop - el.clientHeight > 120);
      stickyHeader.sync(true);
    });
  }, [stickyHeader, setScrolledAway]);

  const capturePreResizeScroll = useCallback(() => {
    if (preResizeScrollTopRef.current === null && scroller.current) {
      preResizeScrollTopRef.current = scroller.current.scrollTop;
    }
  }, []);

  const cancelReply = useCallback(() => {
    if (!hasReplyTarget) return;
    capturePreResizeScroll();
    const base = captureCurrentTarget();
    if (base) {
      onDraftChange(draftRef.current, { kind: "page", anchor: base.anchor });
    } else if (target) {
      onDraftChange(draftRef.current, { kind: "page", anchor: target.anchor });
    }
    onClearQuote();
  }, [
    hasReplyTarget,
    capturePreResizeScroll,
    captureCurrentTarget,
    onDraftChange,
    target,
    onClearQuote,
  ]);

  const cancelEditing = useCallback(() => {
    if (!editingId) return;
    capturePreResizeScroll();
    void onCancelEdit();
  }, [editingId, capturePreResizeScroll, onCancelEdit]);

  // Document Escape closes popovers / edit / reply first, then closes Notebook.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (contextMenu) {
        setContextMenu(null);
        return;
      }
      if (menuOpen) {
        setMenuOpen(false);
        return;
      }
      if (editingId) {
        cancelEditing();
        return;
      }
      if (hasReplyTarget) {
        cancelReply();
        return;
      }
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    open,
    contextMenu,
    menuOpen,
    editingId,
    hasReplyTarget,
    cancelEditing,
    cancelReply,
    onClose,
  ]);

  const handleSend = useCallback(async () => {
    const trimmed = draftRef.current.trim();
    if (!trimmed || !ready || saving) return;

    if (editingId) {
      capturePreResizeScroll();
      const el = scroller.current;
      const wasNearBottom =
        Boolean(el) &&
        order === "time" &&
        el!.scrollHeight - el!.scrollTop - el!.clientHeight < 48;
      const saved = await onSend((savedId) => {
        setEditedIds((prev) => new Set(prev).add(savedId));
        setRestoredIds(new Set([savedId]));
        window.clearTimeout(restoreClearTimerRef.current);
        restoreClearTimerRef.current = window.setTimeout(() => {
          setRestoredIds(new Set());
        }, 850);
      });
      if (saved && wasNearBottom) {
        requestAnimationFrame(() => {
          const node = scroller.current;
          if (node) node.scrollTop = node.scrollHeight;
        });
      }
      return;
    }

    const isHighlightReply =
      target?.kind === "highlight" || target?.kind === "selection";
    const highlightColor =
      target?.kind === "highlight" ? target.quote.color : undefined;
    const pillRect = composerPillRef.current?.getBoundingClientRect();
    sendOriginRef.current = pillRect
      ? {
          rect: {
            left: pillRect.left,
            top: pillRect.top,
            width: pillRect.width,
            height: pillRect.height,
            bottom: pillRect.bottom,
          },
          isReply: hasReplyTarget,
        }
      : null;
    const el = scroller.current;
    sendWasAtBottomRef.current =
      Boolean(el) &&
      order === "time" &&
      !useVirtualRef.current &&
      el!.scrollHeight - el!.scrollTop - el!.clientHeight < 80;
    sendPinUntilRef.current = performance.now() + 800;

    let createdId: string | null = null;
    const saved = await onSend((savedId) => {
      createdId = savedId;
    });
    if (!saved || !createdId) {
      sendOriginRef.current = null;
      sendWasAtBottomRef.current = false;
      return;
    }

    onClearQuote();
    animatedSentIdRef.current = null;
    setJustSentId(createdId);
    window.clearTimeout(justSentTimerRef.current);
    justSentTimerRef.current = window.setTimeout(() => {
      setJustSentId(null);
    }, 640);

    if (order !== "time") setOrder("time");
    if (kindRef.current === "highlights" && !isHighlightReply) setKind("all");
    if (
      inkFilterRef.current &&
      (!isHighlightReply || highlightColor !== inkFilterRef.current)
    ) {
      setInkFilter(null);
    }
  }, [
    ready,
    saving,
    editingId,
    capturePreResizeScroll,
    order,
    onSend,
    target,
    hasReplyTarget,
    onClearQuote,
  ]);

  const handleStartEdit = useCallback(
    async (entry: StreamNotebookEntry) => {
      setMenuOpen(false);
      setContextMenu(null);

      // Bare highlight ("Add note"): focus synchronously for iOS keyboard,
      // then attach highlight to the retained compose draft.
      if (entry.highlight) {
        inputRef.current?.focus({ preventScroll: true });
        openKeyboard();
        if (editingId) await onCancelEdit();
        const hlTarget = highlightNoteTarget(entry.highlight, true);
        capturePreResizeScroll();
        onDraftChange(composeDraftRef.current, hlTarget);
        return;
      }

      // Existing note: focus synchronously inside user gesture for iOS keyboard.
      inputRef.current?.focus({ preventScroll: true });
      openKeyboard();
      capturePreResizeScroll();
      const ok = await onStartEdit(entry.id);
      if (!ok) return;
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus({ preventScroll: true });
        const end = input.value.length;
        input.setSelectionRange(end, end);
      });
    },
    [
      editingId,
      onCancelEdit,
      capturePreResizeScroll,
      onDraftChange,
      openKeyboard,
      onStartEdit,
    ],
  );

  const handleStartReply = useCallback(
    async (entry: StreamNotebookEntry) => {
      setMenuOpen(false);
      setContextMenu(null);
      // Focus synchronously inside user gesture so iOS Safari opens the keyboard.
      inputRef.current?.focus({ preventScroll: true });
      openKeyboard();
      if (editingId) await onCancelEdit();

      capturePreResizeScroll();
      if (entry.highlight) {
        onDraftChange(
          composeDraftRef.current,
          highlightNoteTarget(entry.highlight, true),
        );
        return;
      }
      if (entry.quote && entry.highlightId && entry.anchor) {
        onDraftChange(composeDraftRef.current, {
          kind: "highlight",
          anchor: entry.anchor,
          highlightId: entry.highlightId,
          quote: { text: entry.quote.selectedText, color: entry.quote.color },
        });
        return;
      }
      const base = captureCurrentTarget();
      const anchor = base?.anchor ?? entry.anchor;
      if (!anchor) return;
      const previewSource =
        entry.text.trim() || entry.quote?.selectedText || "";
      onDraftChange(composeDraftRef.current, {
        kind: "page",
        anchor,
        replyTo: {
          noteId: entry.id,
          preview: previewSource.slice(0, 160),
          ...(entry.location.page ? { page: entry.location.page } : {}),
        },
      });
    },
    [
      editingId,
      onCancelEdit,
      capturePreResizeScroll,
      onDraftChange,
      captureCurrentTarget,
      openKeyboard,
    ],
  );

  const handleCopy = useCallback((entry: StreamNotebookEntry) => {
    const content = [entry.quote?.selectedText, entry.text]
      .filter(Boolean)
      .join("\n\n");
    if (content && typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(content).catch(() => {});
    }
    showLiftToast({
      id: "stream-notebook-copy",
      message: "Copied to clipboard",
      icon: Copy,
      duration: 2400,
    });
  }, []);

  const handleDelete = useCallback(
    (entry: StreamNotebookEntry) => {
      setContextMenu(null);
      if (
        (target?.kind === "page" && target.replyTo?.noteId === entry.id) ||
        (target?.kind === "highlight" && target.highlightId === entry.id)
      ) {
        cancelReply();
      }
      if (deletingIds.has(entry.id)) return;

      const entryRef: NotebookEntryRef = {
        kind: entry.highlight ? "highlight" : "note",
        id: entry.id,
      };

      const commitDelete = async () => {
        triggerReflow();
        await onDelete(entryRef);
        setDeletingIds((prev) => {
          if (!prev.has(entry.id)) return prev;
          const next = new Set(prev);
          next.delete(entry.id);
          return next;
        });
      };

      if (reduced) {
        void commitDelete();
        return;
      }

      setDeletingIds((prev) => new Set(prev).add(entry.id));
      window.setTimeout(
        () => void commitDelete(),
        useVirtualRef.current ? 155 : 265,
      );
    },
    [target, cancelReply, deletingIds, triggerReflow, onDelete, reduced],
  );

  const handleJumpToNote = useCallback(
    (targetId: string) => {
      setContextMenu(null);
      const hasKeyboardInset = pinnedScroll.hasActiveInset();
      if (typingRef.current) closeKeyboard();

      const parentEntry = entryByIdRef.current.get(targetId);
      const clearKind = kindRef.current === "highlights";
      const clearInk =
        inkFilterRef.current !== null &&
        parentEntry?.quote?.color !== inkFilterRef.current;
      if (clearKind) setKind("all");
      if (clearInk) setInkFilter(null);

      const scrollAndFlash = () => {
        const el = scroller.current;
        if (!el) return;
        if (useVirtualRef.current) {
          const rowIndex = rowsRef.current.findIndex(
            (r) => r.kind === "entry" && r.entry.id === targetId,
          );
          if (rowIndex >= 0) {
            virtualizer.scrollToIndex(rowIndex, {
              align: "center",
              behavior: reduced ? "auto" : "smooth",
            });
          }
        } else {
          const cardEl = el.querySelector<HTMLElement>(
            `[data-stream-entry="${CSS.escape(targetId)}"]`,
          );
          if (cardEl) {
            const scrollerRect = el.getBoundingClientRect();
            const cardRect = cardEl.getBoundingClientRect();
            const scale =
              el.offsetHeight > 0 ? scrollerRect.height / el.offsetHeight : 1;
            const relTop = (cardRect.top - scrollerRect.top) / scale;
            const cardH = cardRect.height / scale;
            const centeredTop =
              el.scrollTop + relTop - (el.clientHeight - cardH) / 2;
            el.scrollTo({
              top: Math.max(0, centeredTop),
              behavior: reduced ? "instant" : "smooth",
            });
          }
        }
        setFocusedNoteId(targetId);
        window.clearTimeout(focusNoteTimerRef.current);
        focusNoteTimerRef.current = window.setTimeout(() => {
          setFocusedNoteId(null);
        }, 1200);
      };

      if (hasKeyboardInset) {
        pendingNoteJumpRef.current = scrollAndFlash;
      } else if (clearKind || clearInk) {
        requestAnimationFrame(() => requestAnimationFrame(scrollAndFlash));
      } else {
        scrollAndFlash();
      }
    },
    [closeKeyboard, pinnedScroll, virtualizer, reduced],
  );

  const handleJump = useCallback(
    (entry: StreamNotebookEntry) => {
      setContextMenu(null);
      const recentlyDismissed =
        performance.now() - pinnedScroll.getLastDismissAt() < 320;
      if (typing || kbYRef.current > 2 || recentlyDismissed) {
        if (typing) closeKeyboard();
        return;
      }
      if (entry.highlight) {
        onVisitHighlight(entry.highlight);
        onClose();
        return;
      }
      if (entry.location.page) {
        onVisit(entry.location.page);
        onClose();
      }
    },
    [typing, closeKeyboard, pinnedScroll, onVisitHighlight, onVisit, onClose],
  );

  // Shared headless left-edge & full-screen swipe-right-to-pop
  const { edgeHandlers, surfaceHandlers } = useSwipeBack({
    enabled: open,
    width,
    ignoreSelector:
      "[data-composer-pill],[data-reply-banner],[data-edit-banner],[data-filter-popover],[data-entry-context-menu],textarea,input",
    onLock: () => {
      setMenuOpen(false);
      setContextMenu(null);
      if (typingRef.current) closeKeyboard();
    },
    onProgress: (next) => progress.set(next),
    getProgress: () => progress.get(),
    onDismiss: onClose,
    onCancel: () => animateProgress(1),
  });

  // Shared headless interactive keyboard dismiss drag on composer
  const composerDragHandlers = useInteractiveKeyboardDismiss({
    enabled: typing,
    nativeKeyboard: true,
    keyboardHeight: FALLBACK_KEYBOARD_HEIGHT,
    inputRef,
    getHeight: getKeyboardHeight,
    setHeight: setKeyboardHeight,
    stopAnimation: stopKeyboardAnim,
    onScrubStart: () => handleKeyboardStart(0),
    onDismiss: closeKeyboard,
    onSnapBack: (targetHeight, velocity) =>
      animateKeyboardTo(targetHeight, velocity),
  });

  const handleDesktopContextMenu = useCallback(
    (targetEntry: StreamNotebookEntry, clientX: number, clientY: number) => {
      const vw = typeof window !== "undefined" ? window.innerWidth : 390;
      const vh = typeof window !== "undefined" ? window.innerHeight : 844;
      setMenuOpen(false);
      setContextMenu({
        entry: targetEntry,
        x: Math.min(Math.max(12, clientX), vw - 204),
        y: Math.min(Math.max(64, clientY), vh - 220),
      });
    },
    [],
  );

  const handleScrollToBottomClick = useCallback(
    () => scrollToBottom(true),
    [scrollToBottom],
  );

  const activeFilterCount =
    (order === "chapter" ? 1 : 0) +
    (kind !== "all" ? 1 : 0) +
    (inkFilter ? 1 : 0);

  const subtitle = useMemo(() => {
    const countLabel = `${visibleEntries.length} ${visibleEntries.length === 1 ? "entry" : "entries"}`;
    if (order === "chapter") return `By chapter · ${countLabel}`;
    if (kind !== "all") {
      return `${kind === "notes" ? "Notes" : "Quotes"} · ${countLabel}`;
    }
    return countLabel;
  }, [visibleEntries.length, order, kind]);

  const trimmedDraft = draft.trim();
  const canSubmit = Boolean(
    ready &&
    !saving &&
    trimmedDraft.length > 0 &&
    (!isEditing || !editingEntry || trimmedDraft !== editingEntry.text.trim()),
  );
  const showActionButton = isEditing || trimmedDraft.length > 0;

  const bannerInfo = useMemo(() => {
    if (editingId) {
      const accent = editingEntry?.quote
        ? inkColorVar(editingEntry.quote.color)
        : "var(--foreground)";
      const pageSuffix = editingEntry?.location.page
        ? ` · p. ${editingEntry.location.page}`
        : "";
      return {
        key: `edit:${editingId}`,
        isEdit: true,
        accent,
        heading: `Editing note${pageSuffix}`,
        preview:
          editingEntry?.text.trim() ||
          editingEntry?.quote?.selectedText ||
          draft.trim(),
        serif: false,
      };
    }
    if (target?.kind === "highlight") {
      const matching = entries.find(
        (e) =>
          e.id === target.highlightId || e.highlightId === target.highlightId,
      );
      const pageSuffix = matching?.location.page
        ? ` · p. ${matching.location.page}`
        : "";
      return {
        key: `reply:hl:${target.highlightId}`,
        isEdit: false,
        accent: inkColorVar(target.quote.color),
        heading: `Replying to quote${pageSuffix}`,
        preview: target.quote.text,
        serif: true,
      };
    }
    if (target?.kind === "selection") {
      return {
        key: `reply:sel:${target.anchor.startOffset}`,
        isEdit: false,
        accent: "var(--muted-foreground)",
        heading: "Replying to passage",
        preview: target.text,
        serif: true,
      };
    }
    if (target?.kind === "page" && target.replyTo) {
      const parent = entryById.get(target.replyTo.noteId);
      const page = parent?.location.page ?? target.replyTo.page;
      return {
        key: `reply:note:${target.replyTo.noteId}`,
        isEdit: false,
        accent: "var(--muted-foreground)",
        heading: page ? `Replying to note · p. ${page}` : "Replying to note",
        preview: parent?.text ?? target.replyTo.preview,
        serif: false,
      };
    }
    return null;
  }, [editingId, editingEntry, draft, target, entries, entryById]);

  const placeholder = isEditing
    ? "Edit note…"
    : bannerInfo
      ? "Write a reply…"
      : currentPage
        ? `Note on p. ${currentPage}…`
        : "Write a note…";

  const virtualItems = useVirtual ? virtualizer.getVirtualItems() : [];

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notebook"
      data-stream-notebook
      className="fixed inset-0 z-50 overflow-hidden"
    >
      {/* Gentle iOS scrim over the book during push */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-black"
        style={{ opacity: scrimOpacity }}
      />

      {/* Pushed full-screen Stream Notebook layer */}
      <motion.div style={{ x: notebookX }} className="absolute inset-0">
        {/* Wide, ultra-soft feathered left-edge shadow only while moving */}
        <motion.div
          aria-hidden
          style={{
            opacity: edgeShadowOpacity,
            background:
              "linear-gradient(to left, rgba(0,0,0,0.065) 0%, rgba(0,0,0,0.025) 38%, transparent 100%)",
          }}
          className="pointer-events-none absolute inset-y-0 -left-7 w-7"
        />

        <section
          ref={setNotebookEl}
          aria-label="Book notebook"
          className="relative flex size-full flex-col overflow-clip bg-[var(--stream-canvas)] [--stream-canvas:color-mix(in_srgb,var(--background)_93.5%,var(--foreground)_6.5%)] dark:[--stream-canvas:var(--background)]"
        >
          {/* Interactive left-edge swipe-back gesture strip */}
          <div
            data-edge-swipe
            {...edgeHandlers}
            style={{
              top: "calc(env(safe-area-inset-top, 0px) + 56px)",
              bottom: `${effectiveComposerHeight + 16}px`,
            }}
            className="absolute left-0 z-40 w-6 touch-pan-y"
          />

          {/* Scrollable Stream (stationary scroller; GPU transform on trackRef) */}
          <div
            ref={scroller}
            data-stream-scroll
            onScroll={handleScroll}
            {...surfaceHandlers}
            onClick={() => {
              if (menuOpen) setMenuOpen(false);
              if (contextMenu) setContextMenu(null);
              if (typing) closeKeyboard();
            }}
            className="flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3.5 [overflow-anchor:none]"
            style={{
              paddingTop:
                "calc(env(safe-area-inset-top, 0px) + 64px + var(--kb-top-comp, 0px))",
              paddingBottom: `calc(${effectiveComposerHeight + 18}px + var(--kb-bottom-comp, 0px))`,
            }}
          >
            <div
              ref={trackRef}
              className="mx-auto flex min-h-full max-w-[460px] flex-col justify-end"
            >
              {entries.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
                  <p className="font-serif text-[17px] leading-relaxed text-muted-foreground">
                    Write your first note below. Your thoughts and saved quotes
                    will appear here.
                  </p>
                </div>
              ) : rows.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center py-20 text-center">
                  <p className="text-[14px] font-medium text-foreground/80">
                    Nothing matches these filters.
                  </p>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setKind("all");
                      setInkFilter(null);
                    }}
                    className="mt-2 text-[13px] text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
                  >
                    Show everything
                  </button>
                </div>
              ) : !useVirtual ? (
                <div ref={listContainerRef} className="relative w-full">
                  {rows.map((row) =>
                    row.kind === "header" ? (
                      <div
                        key={row.key}
                        data-inline-header={row.sectionKey}
                        data-inline-header-label={row.label}
                        data-notebook-group={row.chapterIndex}
                        className="pointer-events-none flex select-none justify-center pb-2 pt-2.5"
                      >
                        <span
                          className={cn(
                            INLINE_PILL_CLASS,
                            "max-w-[82%] truncate",
                          )}
                        >
                          {row.label}
                        </span>
                      </div>
                    ) : (
                      (() => {
                        const entry = row.entry;
                        const parent = entry.replyToNoteId
                          ? entryById.get(entry.replyToNoteId)
                          : undefined;
                        const replyTargetText = entry.replyToNoteId
                          ? (parent?.text ?? entry.replyPreview ?? "")
                          : null;
                        const replyTargetDeleted = Boolean(
                          entry.replyToNoteId && !parent,
                        );
                        const replyTargetPage =
                          parent?.location.page || entry.replyToPage || null;
                        const isEdited =
                          entry.kind === "note" &&
                          (editedIds.has(entry.id) ||
                            entry.updatedAt > entry.createdAt + 1000);
                        return (
                          <ProductionStreamEntry
                            key={row.key}
                            entry={entry}
                            order={order}
                            isNew={entry.id === justSentId}
                            isDeleting={deletingIds.has(entry.id)}
                            isRestored={restoredIds.has(entry.id)}
                            isFocused={focusedNoteId === entry.id}
                            isEdited={isEdited}
                            replyTargetText={replyTargetText}
                            replyTargetPage={replyTargetPage}
                            replyTargetDeleted={replyTargetDeleted}
                            disableLift={typing}
                            collapseOnDelete
                            reducedMotion={reduced}
                            onJump={handleJump}
                            onJumpToNote={handleJumpToNote}
                            onEdit={handleStartEdit}
                            onReply={handleStartReply}
                            onCopy={handleCopy}
                            onDelete={handleDelete}
                            onDesktopContextMenu={handleDesktopContextMenu}
                          />
                        );
                      })()
                    ),
                  )}
                </div>
              ) : (
                <div
                  className="relative w-full"
                  style={{ height: `${totalVirtualHeight}px` }}
                >
                  {virtualItems.map((virtualItem) => {
                    const row = rows[virtualItem.index]!;
                    return (
                      <div
                        key={virtualItem.key}
                        data-index={virtualItem.index}
                        data-virtual-row={row.kind}
                        ref={virtualizer.measureElement}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          transform: `translate3d(0, ${virtualItem.start}px, 0)`,
                          transition: reflowing
                            ? "transform 260ms cubic-bezier(0.32, 0.72, 0, 1)"
                            : undefined,
                        }}
                      >
                        {row.kind === "header" ? (
                          <div
                            data-inline-header={row.sectionKey}
                            data-inline-header-label={row.label}
                            data-notebook-group={row.chapterIndex}
                            className="pointer-events-none flex select-none justify-center pb-2 pt-2.5"
                          >
                            <span
                              className={cn(
                                INLINE_PILL_CLASS,
                                "max-w-[82%] truncate",
                              )}
                            >
                              {row.label}
                            </span>
                          </div>
                        ) : (
                          (() => {
                            const entry = row.entry;
                            const parent = entry.replyToNoteId
                              ? entryById.get(entry.replyToNoteId)
                              : undefined;
                            const replyTargetText = entry.replyToNoteId
                              ? (parent?.text ?? entry.replyPreview ?? "")
                              : null;
                            const replyTargetDeleted = Boolean(
                              entry.replyToNoteId && !parent,
                            );
                            const replyTargetPage =
                              parent?.location.page ||
                              entry.replyToPage ||
                              null;
                            const isEdited =
                              entry.kind === "note" &&
                              (editedIds.has(entry.id) ||
                                entry.updatedAt > entry.createdAt + 1000);
                            return (
                              <ProductionStreamEntry
                                entry={entry}
                                order={order}
                                isNew={entry.id === justSentId}
                                isDeleting={deletingIds.has(entry.id)}
                                isRestored={restoredIds.has(entry.id)}
                                isFocused={focusedNoteId === entry.id}
                                isEdited={isEdited}
                                replyTargetText={replyTargetText}
                                replyTargetPage={replyTargetPage}
                                replyTargetDeleted={replyTargetDeleted}
                                disableLift={typing}
                                collapseOnDelete={false}
                                reducedMotion={reduced}
                                onJump={handleJump}
                                onJumpToNote={handleJumpToNote}
                                onEdit={handleStartEdit}
                                onReply={handleStartReply}
                                onCopy={handleCopy}
                                onDelete={handleDelete}
                                onDesktopContextMenu={handleDesktopContextMenu}
                              />
                            );
                          })()
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Top Progressive EdgeEffect */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 z-30"
            style={{
              height: "calc(env(safe-area-inset-top, 0px) + 88px)",
              background:
                "linear-gradient(to bottom, var(--stream-canvas) 0%, color-mix(in srgb, var(--stream-canvas) 92%, transparent) 60%, transparent 100%)",
            }}
          />

          {/* Telegram Sticky-Fading Date / Chapter Header */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 z-[32] flex justify-center overflow-hidden px-4"
            style={{
              top: "calc(env(safe-area-inset-top, 0px) + 60px)",
              height: "32px",
            }}
          >
            <div
              ref={floatingHeaderWrapRef}
              data-floating-header
              style={{ opacity: 0 }}
              className="flex items-start justify-center will-change-transform"
            >
              <span
                ref={floatingHeaderTextRef}
                className={cn(PILL_CLASS, "max-w-[290px] truncate")}
              />
            </div>
          </div>

          {/* Floating Liquid-Glass Top Navigation Bar */}
          <header
            className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between px-3 pb-2"
            style={{
              paddingTop: "calc(env(safe-area-inset-top, 0px) + 8px)",
            }}
          >
            {/* Left: 40×40 circular glass Back button */}
            <button
              type="button"
              data-notebook-back
              aria-label="Back to book"
              onClick={onClose}
              className={cn(
                "pointer-events-auto inline-flex size-10 items-center justify-center rounded-full text-foreground transition-transform active:scale-92",
                GLASS_SURFACE,
              )}
            >
              <ChevronLeft className="size-[21px] -translate-x-[1px] stroke-[2.1]" />
            </button>

            {/* Center: Floating glass title capsule */}
            <button
              type="button"
              data-toggle-menu-title
              onClick={(event) => {
                event.stopPropagation();
                setContextMenu(null);
                setMenuOpen((shown) => !shown);
              }}
              className={cn(
                "pointer-events-auto flex h-10 flex-col items-center justify-center rounded-full px-4 transition-transform active:scale-96",
                GLASS_SURFACE,
              )}
            >
              <span className="text-[14px] font-semibold leading-[1.15] tracking-[-0.015em] text-foreground">
                Notebook
              </span>
              <span className="text-[10.5px] leading-[1.15] tabular-nums text-muted-foreground">
                {subtitle}
              </span>
            </button>

            {/* Right: 40×40 circular glass Filter / Order button */}
            <button
              type="button"
              data-toggle-filters
              aria-label="Sort and filter notebook"
              aria-expanded={menuOpen}
              onClick={(event) => {
                event.stopPropagation();
                setContextMenu(null);
                setMenuOpen((shown) => !shown);
              }}
              className={cn(
                "pointer-events-auto relative inline-flex size-10 items-center justify-center rounded-full text-foreground transition-transform active:scale-92",
                GLASS_SURFACE,
              )}
            >
              <SlidersHorizontal className="size-[16.5px] stroke-[1.9]" />
              {activeFilterCount > 0 && (
                <span
                  aria-hidden
                  className="absolute right-[9px] top-[9px] size-[6px] rounded-full bg-foreground ring-[1.5px] ring-background"
                />
              )}
            </button>
          </header>

          {/* Floating Liquid-Glass View & Filter Popover */}
          <AnimatePresence>
            {menuOpen && (
              <motion.div
                key="view-menu"
                data-filter-popover
                initial={{ opacity: 0, y: -8, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.95 }}
                transition={{ duration: 0.2, ease: EASE }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => event.stopPropagation()}
                style={{ top: "calc(env(safe-area-inset-top, 0px) + 56px)" }}
                className={cn(
                  "absolute right-3 z-40 w-[248px] origin-top-right rounded-[22px] p-3",
                  GLASS_POPOVER,
                )}
              >
                {/* Sort Order */}
                <div className="mb-2.5">
                  <div className="mb-1.5 px-1 text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground/80">
                    Order
                  </div>
                  <div className="grid grid-cols-2 gap-1 rounded-[12px] bg-foreground/[0.05] p-0.5 dark:bg-white/[0.06]">
                    {(
                      [
                        ["time", "Stream"],
                        ["chapter", "By chapter"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        data-order-option={value}
                        onClick={() => setOrder(value)}
                        className={cn(
                          "rounded-[10px] py-1.5 text-[12px] font-medium transition-all",
                          order === value
                            ? "bg-background text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.06)] dark:bg-card"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Kind Filter */}
                <div className="mb-2.5">
                  <div className="mb-1.5 px-1 text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground/80">
                    Show
                  </div>
                  <div className="grid grid-cols-3 gap-0.5 rounded-[12px] bg-foreground/[0.05] p-0.5 dark:bg-white/[0.06]">
                    {(
                      [
                        ["all", "All"],
                        ["notes", "Notes"],
                        ["highlights", "Quotes"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        data-kind-filter={value}
                        onClick={() => setKind(value)}
                        className={cn(
                          "rounded-[10px] py-1.5 text-[11.5px] font-medium transition-all",
                          kind === value
                            ? "bg-background text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.06)] dark:bg-card"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Ink Filter */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between px-1">
                    <span className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground/80">
                      Ink
                    </span>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setOrder("time");
                          setKind("all");
                          setInkFilter(null);
                        }}
                        className="text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-center gap-1 rounded-[12px] bg-foreground/[0.04] px-2 py-1 dark:bg-white/[0.05]">
                    <InkStrokes
                      label="Filter by ink"
                      size="small"
                      dimOthers={Boolean(inkFilter)}
                      isChosen={(ink) => inkFilter === ink}
                      onChoose={(picked) =>
                        setInkFilter((current) =>
                          current === picked ? null : picked,
                        )
                      }
                      nameOf={(ink, chosen) =>
                        chosen ? `Clear ${ink} filter` : `Filter by ${ink}`
                      }
                    />
                    {inkFilter && (
                      <button
                        type="button"
                        aria-label="Clear ink filter"
                        onClick={() => setInkFilter(null)}
                        className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bottom Progressive EdgeEffect (tracks composer 1:1 via GPU dockY) */}
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 z-20 will-change-transform"
            style={{
              y: dockY,
              height: `${effectiveComposerHeight + 12}px`,
              background:
                "linear-gradient(to top, var(--stream-canvas) 0%, color-mix(in srgb, var(--stream-canvas) 92%, transparent) 58%, transparent 100%)",
            }}
          />

          {/* Floating 40×40 Glass Scroll-to-Bottom Button */}
          <ScrollToBottomButton
            enabled={order === "time"}
            composerHeight={effectiveComposerHeight}
            dockY={dockY}
            bindVisibility={setScrollAwayVisRef}
            onClick={handleScrollToBottomClick}
          />

          {/* Telegram-Grade Floating Glass Composer (locked 1:1 to keyboard kbY) */}
          <motion.div
            ref={composerDockRef}
            data-note-composer
            className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-3 pt-1 will-change-transform"
            style={{
              y: dockY,
              paddingBottom: "max(env(safe-area-inset-bottom, 0px), 14px)",
            }}
          >
            {/* Detached floating Reply / Edit glass bar: pure GPU transform+opacity
                so opening/closing never reflows the focused <textarea> or jumps iOS caret */}
            <AnimatePresence initial={false}>
              {bannerInfo && (
                <motion.div
                  key={bannerInfo.key}
                  data-reply-banner={!bannerInfo.isEdit ? "true" : undefined}
                  data-edit-banner={bannerInfo.isEdit ? "true" : undefined}
                  data-note-edit-strip={bannerInfo.isEdit ? "" : undefined}
                  data-testid={!bannerInfo.isEdit ? "note-quote" : undefined}
                  initial={{ opacity: 0, y: 10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{
                    opacity: 0,
                    y: 8,
                    scale: 0.96,
                    pointerEvents: "none",
                  }}
                  transition={{ duration: 0.16, ease: EASE }}
                  className="pointer-events-none absolute inset-x-3 bottom-[calc(100%+2px)]"
                >
                  <div
                    style={
                      { "--reply-ink": bannerInfo.accent } as CSSProperties
                    }
                    className={cn(
                      "pointer-events-auto mx-auto flex max-w-[460px] items-center gap-2 rounded-[16px] py-2 pl-3 pr-2",
                      GLASS_SURFACE,
                    )}
                  >
                    <span
                      aria-hidden
                      className="h-7 w-[2.5px] shrink-0 rounded-full bg-[var(--reply-ink)]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 text-[10.5px] font-medium leading-[1.2] text-muted-foreground">
                        {bannerInfo.isEdit && <Pencil className="size-2.5" />}
                        <span>{bannerInfo.heading}</span>
                      </div>
                      <p
                        className={cn(
                          "truncate text-[12.5px] leading-[1.35] text-foreground/85",
                          bannerInfo.serif && "font-serif",
                        )}
                      >
                        {bannerInfo.preview}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={
                        bannerInfo.isEdit ? "Cancel editing" : "Cancel reply"
                      }
                      disabled={saving}
                      onPointerDown={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        if (bannerInfo.isEdit) cancelEditing();
                        else cancelReply();
                      }}
                      className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {error && (
              <p
                role="alert"
                className="pointer-events-auto mx-auto mb-1.5 max-w-[460px] rounded-xl bg-background/95 px-3 py-1.5 text-xs text-destructive shadow-sm"
              >
                {error}
              </p>
            )}

            <div
              ref={composerPillRef}
              data-composer-pill
              data-note-input-surface
              {...composerDragHandlers}
              className={cn(
                "pointer-events-auto mx-auto max-w-[460px] overflow-hidden rounded-[20px] transition-shadow",
                GLASS_SURFACE,
              )}
            >
              {/* Multiline 40px..140px capsule row: Enter inserts newline (Telegram mobile); Cmd/Ctrl+Enter sends */}
              <div className="relative flex min-h-[40px] items-end py-[10px]">
                <textarea
                  ref={inputRef}
                  data-stream-input
                  rows={1}
                  enterKeyHint="enter"
                  aria-label={isEditing ? "Edit note" : "Write a note"}
                  value={draft}
                  disabled={!ready}
                  readOnly={saving}
                  placeholder={placeholder}
                  onFocus={() => openKeyboard()}
                  onBlur={() => setTyping(false)}
                  onChange={(event) => {
                    if (saving) return;
                    const nextTarget = target ?? captureCurrentTarget();
                    if (nextTarget) {
                      onDraftChange(event.target.value, nextTarget);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      (event.metaKey || event.ctrlKey) &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      if (canSubmit) void handleSend();
                    }
                  }}
                  className="block h-[20px] min-h-[20px] max-h-[120px] w-full resize-none bg-transparent py-0 pl-4 pr-[44px] text-[16px] leading-[20px] text-foreground placeholder:text-muted-foreground/65 focus:outline-none"
                />

                {/* Concentric 34×34 Telegram Send (↑) / Save Edit (✓) circle */}
                <AnimatePresence>
                  {showActionButton && (
                    <motion.button
                      key="send"
                      type="button"
                      data-stream-send
                      aria-label={isEditing ? "Save changes" : "Save note"}
                      disabled={!canSubmit}
                      initial={{
                        scale: 0.52,
                        opacity: 0,
                        filter: "blur(4px)",
                      }}
                      animate={{
                        scale: 1,
                        opacity: canSubmit ? 1 : 0.35,
                        filter: "blur(0px)",
                        transition: SEND_BUTTON_SPRING,
                      }}
                      exit={{
                        scale: 0.52,
                        opacity: 0,
                        filter: "blur(4px)",
                        transition: {
                          duration: 0.13,
                          ease: [0.4, 0, 1, 1],
                        },
                      }}
                      whileTap={
                        canSubmit
                          ? { scale: 0.86, transition: { duration: 0.08 } }
                          : undefined
                      }
                      onPointerDown={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void handleSend()}
                      className="absolute bottom-[3px] right-[3px] inline-flex size-[34px] items-center justify-center rounded-full bg-foreground text-background shadow-[0_1px_4px_rgba(0,0,0,0.16)] disabled:pointer-events-none"
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        {isEditing ? (
                          <motion.span
                            key="check"
                            initial={{
                              scale: 0.6,
                              opacity: 0,
                              filter: "blur(2px)",
                            }}
                            animate={{
                              scale: 1,
                              opacity: 1,
                              filter: "blur(0px)",
                            }}
                            exit={{
                              scale: 0.6,
                              opacity: 0,
                              filter: "blur(2px)",
                            }}
                            transition={{ duration: 0.12, ease: EASE }}
                            className="inline-flex"
                          >
                            <Check className="size-[17px] stroke-[2.6]" />
                          </motion.span>
                        ) : (
                          <motion.span
                            key="arrow"
                            initial={{
                              scale: 0.6,
                              opacity: 0,
                              filter: "blur(2px)",
                            }}
                            animate={{
                              scale: 1,
                              opacity: 1,
                              filter: "blur(0px)",
                            }}
                            exit={{
                              scale: 0.6,
                              opacity: 0,
                              filter: "blur(2px)",
                            }}
                            transition={{ duration: 0.12, ease: EASE }}
                            className="inline-flex"
                          >
                            <ArrowUp className="size-[17px] stroke-[2.5]" />
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </motion.div>
        </section>
      </motion.div>

      {/* Desktop right-click fallback menu portaled above toasts (z-[95] > lift-toast z-90) */}
      {createPortal(
        <AnimatePresence>
          {contextMenu && (
            <motion.div
              key={contextMenu.entry.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, pointerEvents: "none" }}
              transition={{ duration: 0.14 }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setContextMenu(null)}
              onContextMenu={(event) => {
                event.preventDefault();
                setContextMenu(null);
              }}
              className="fixed inset-0 z-[95]"
            >
              <motion.div
                role="menu"
                aria-label="Entry actions"
                data-entry-context-menu
                initial={{ opacity: 0, scale: 0.94, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: -4 }}
                transition={{ duration: 0.16, ease: EASE }}
                style={{ left: contextMenu.x, top: contextMenu.y }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => event.stopPropagation()}
                className={cn(
                  "fixed w-[192px] overflow-hidden rounded-[16px] p-1.5",
                  GLASS_POPOVER,
                )}
              >
                {(contextMenu.entry.highlight ||
                  contextMenu.entry.location.page > 0) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleJump(contextMenu.entry)}
                    className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06]"
                  >
                    <BookOpen className="size-4 text-muted-foreground" />
                    <span>
                      {contextMenu.entry.location.page
                        ? `Go to p. ${contextMenu.entry.location.page}`
                        : "Go to highlight"}
                    </span>
                  </button>
                )}
                {contextMenu.entry.kind !== "bookmark" && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleStartEdit(contextMenu.entry)}
                    className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06]"
                  >
                    <Pencil className="size-4 text-muted-foreground" />
                    <span>
                      {contextMenu.entry.highlight ? "Add note" : "Edit"}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleStartReply(contextMenu.entry)}
                  className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06]"
                >
                  <CornerUpLeft className="size-4 text-muted-foreground" />
                  <span>Reply</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleCopy(contextMenu.entry);
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06]"
                >
                  <Copy className="size-4 text-muted-foreground" />
                  <span>Copy</span>
                </button>
                <div className="my-1 h-px bg-foreground/[0.08]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleDelete(contextMenu.entry)}
                  className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-destructive transition-colors hover:bg-destructive/10"
                >
                  <Trash2 className="size-4" />
                  <span>Delete</span>
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>,
    document.body,
  );
}

/** Isolated Scroll-to-Bottom glass button so toggling visibility never re-renders the stream. */
const ScrollToBottomButton = memo(function ScrollToBottomButton({
  enabled,
  composerHeight,
  dockY,
  bindVisibility,
  onClick,
}: {
  enabled: boolean;
  composerHeight: number;
  dockY: MotionValue<number>;
  bindVisibility: { current: ((shown: boolean) => void) | null };
  onClick: () => void;
}) {
  const [visible, setVisible] = useState(false);

  useLayoutEffect(() => {
    // oxlint-disable-next-line react/immutability -- Bind this visibility ref only while the overlay is mounted.
    bindVisibility.current = setVisible;
    return () => {
      bindVisibility.current = null;
    };
  }, [bindVisibility]);

  return (
    <AnimatePresence>
      {visible && enabled && (
        <motion.button
          type="button"
          data-scroll-bottom
          aria-label="Scroll to newest"
          initial={{ opacity: 0, scale: 0.82 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.82 }}
          transition={SPRING_SNAP}
          onClick={onClick}
          style={{
            bottom: `${composerHeight + 10}px`,
            y: dockY,
          }}
          className={cn(
            "absolute right-3 z-30 inline-flex size-10 items-center justify-center rounded-full text-foreground will-change-transform",
            GLASS_SURFACE,
          )}
        >
          <ArrowDown className="size-[18px] stroke-[2]" />
        </motion.button>
      )}
    </AnimatePresence>
  );
});

const ProductionStreamEntry = memo(function ProductionStreamEntry({
  entry,
  order,
  isNew,
  isDeleting,
  isRestored,
  isFocused,
  isEdited,
  replyTargetText,
  replyTargetPage,
  replyTargetDeleted,
  disableLift,
  collapseOnDelete,
  reducedMotion,
  onJump,
  onJumpToNote,
  onEdit,
  onReply,
  onCopy,
  onDelete,
  onDesktopContextMenu,
}: {
  entry: StreamNotebookEntry;
  order: StreamOrder;
  isNew: boolean;
  isDeleting: boolean;
  isRestored: boolean;
  isFocused: boolean;
  isEdited: boolean;
  replyTargetText: string | null;
  replyTargetPage: number | null;
  replyTargetDeleted: boolean;
  disableLift: boolean;
  collapseOnDelete: boolean;
  reducedMotion: boolean;
  onJump: (entry: StreamNotebookEntry) => void;
  onJumpToNote: (targetId: string) => void;
  onEdit: (entry: StreamNotebookEntry) => Promise<void>;
  onReply: (entry: StreamNotebookEntry) => Promise<void>;
  onCopy: (entry: StreamNotebookEntry) => void;
  onDelete: (entry: StreamNotebookEntry) => void;
  onDesktopContextMenu: (
    entry: StreamNotebookEntry,
    clientX: number,
    clientY: number,
  ) => void;
}) {
  const isStandaloneThought = !entry.quote;
  const ink = inkColorVar(entry.quote?.color);
  const time = compactTime(entry.createdAt);
  const hasPage = entry.location.page > 0;
  const canJump = Boolean(entry.highlight || hasPage);

  const rowWrapRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const replyBadgeRef = useRef<HTMLSpanElement>(null);

  // Telegram-style LiftMenu (press-shrink-lift physics shared with Library covers)
  const liftRef = useLiftMenu({
    label: entry.quote
      ? hasPage
        ? `Actions for highlight on page ${entry.location.page}`
        : "Actions for highlight"
      : hasPage
        ? `Actions for note on page ${entry.location.page}`
        : "Actions for note",
    disabled: disableLift || isDeleting,
    items: (): LiftMenuItem[] => {
      const list: LiftMenuItem[] = [];
      if (canJump) {
        list.push({
          label: hasPage
            ? `Go to p. ${entry.location.page}`
            : "Go to highlight",
          icon: BookOpen,
          when: "leaving",
          onSelect: () => onJump(entry),
        });
      }
      if (entry.kind !== "bookmark") {
        list.push({
          label: entry.highlight ? "Add note" : "Edit",
          icon: Pencil,
          onSelect: () => void onEdit(entry),
        });
      }
      list.push(
        {
          label: "Reply",
          icon: CornerUpLeft,
          onSelect: () => void onReply(entry),
        },
        {
          label: "Copy",
          icon: Copy,
          onSelect: () => onCopy(entry),
        },
        { type: "separator" },
        {
          label: "Delete",
          icon: Trash2,
          destructive: true,
          onSelect: () => onDelete(entry),
        },
      );
      return list;
    },
  });

  // Pure GPU WAAPI restore bloom ONLY on initial mount
  const hasMountedRef = useRef(false);
  useLayoutEffect(() => {
    if (hasMountedRef.current) return;
    hasMountedRef.current = true;
    const article = articleRef.current;
    if (!article || reducedMotion) return;
    if (isRestored && !isNew) {
      article.animate(
        [
          { opacity: 0, transform: "scale(0.84)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
      );
    }
  }, [isNew, isRestored, reducedMotion]);

  useLayoutEffect(() => {
    if (!isDeleting || reducedMotion) return;
    const article = articleRef.current;
    const wrap = rowWrapRef.current;
    const articleAnim = article?.animate(
      [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.78)" },
      ],
      {
        duration: 150,
        easing: "cubic-bezier(0.32, 0, 0.67, 0)",
        fill: "forwards",
      },
    );
    let wrapAnim: Animation | undefined;
    if (collapseOnDelete && wrap) {
      const h = wrap.offsetHeight;
      wrap.style.overflow = "hidden";
      wrapAnim = wrap.animate(
        [
          { height: `${h}px`, paddingBottom: "8px" },
          { height: "0px", paddingBottom: "0px" },
        ],
        {
          delay: 60,
          duration: 200,
          easing: "cubic-bezier(0.32, 0.72, 0, 1)",
          fill: "forwards",
        },
      );
    }
    return () => {
      articleAnim?.cancel();
      wrapAnim?.cancel();
      if (wrap) wrap.style.overflow = "";
    };
  }, [isDeleting, collapseOnDelete, reducedMotion]);

  // Shared headless elastic swipe-left gesture (@workbench/elements/stream-motion)
  const { swiping, handlers: swipeHandlers } = useSwipeAction({
    targetRef: articleRef,
    badgeRef: replyBadgeRef,
    disabled: disableLift || isDeleting,
    onTrigger: () => void onReply(entry),
    onThreshold: hapticTick,
  });

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const pointerType = (event.nativeEvent as PointerEvent).pointerType;
      if (pointerType === "touch" || pointerType === "pen") return;
      event.preventDefault();
      event.stopPropagation();
      onDesktopContextMenu(entry, event.clientX, event.clientY);
    },
    [entry, onDesktopContextMenu],
  );

  const metaLeft =
    order === "time"
      ? `${entry.location.chapter}${isEdited ? " · edited" : ""} · ${time}`
      : `${isEdited ? "edited · " : ""}${time}`;

  return (
    <div
      ref={rowWrapRef}
      data-entry-row
      data-note-id={entry.id}
      className="pb-2"
    >
      <div
        ref={liftRef}
        {...swipeHandlers}
        onContextMenu={handleContextMenu}
        className={cn(
          "relative flex touch-pan-y select-none",
          isStandaloneThought ? "justify-end pl-8" : "pr-4",
        )}
      >
        {/* Lazily-mounted circular Reply badge */}
        {swiping && (
          <span
            ref={replyBadgeRef}
            aria-hidden
            style={{ opacity: 0, transform: "translateY(-50%) scale(0.55)" }}
            className="pointer-events-none absolute right-0 top-1/2 inline-flex size-8 items-center justify-center rounded-full bg-background/95 text-foreground shadow-[inset_0_0.5px_0_rgba(255,255,255,0.9),0_0_0_0.5px_rgba(16,15,15,0.08),0_2px_10px_rgba(16,15,15,0.08)] dark:bg-card"
          >
            <CornerUpLeft className="size-4" />
          </span>
        )}

        {isStandaloneThought ? (
          <article
            ref={articleRef}
            data-lift-preview
            data-stream-entry={entry.id}
            className={cn(
              "origin-center max-w-full rounded-[18px] rounded-br-[6px] bg-[color-mix(in_srgb,var(--background)_88%,var(--highlighter-band)_12%)] px-3.5 py-2.5 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.65),0_1px_2px_rgba(16,15,15,0.028)] transition-shadow duration-700 dark:bg-[color-mix(in_srgb,var(--card)_86%,var(--highlighter-band)_14%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.06)]",
              isRestored && "ring-1 ring-foreground/20",
              isFocused &&
                "ring-2 ring-foreground/30 shadow-[0_0_0_4px_color-mix(in_srgb,var(--foreground)_7%,transparent)]",
            )}
          >
            {/* Compact sans-serif note-to-note reply header */}
            {entry.replyToNoteId && replyTargetText !== null && (
              <button
                type="button"
                data-reply-jump={entry.replyToNoteId}
                disabled={replyTargetDeleted}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!replyTargetDeleted && entry.replyToNoteId) {
                    onJumpToNote(entry.replyToNoteId);
                  }
                }}
                className={cn(
                  "mb-2 flex w-full items-center gap-2 rounded-[10px] bg-foreground/[0.048] py-1.5 pl-2.5 pr-2.5 text-left transition-colors dark:bg-white/[0.065]",
                  replyTargetDeleted
                    ? "cursor-default opacity-75"
                    : "hover:bg-foreground/[0.08] active:scale-[0.99] dark:hover:bg-white/[0.1]",
                )}
              >
                <span
                  aria-hidden
                  className="h-6 w-[2px] shrink-0 rounded-full bg-foreground/35 dark:bg-foreground/40"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 text-[10px] font-medium leading-[1.2] text-muted-foreground">
                    <CornerUpLeft className="size-2.5 shrink-0" />
                    <span>
                      {replyTargetDeleted
                        ? "Deleted note"
                        : replyTargetPage
                          ? `Note · p. ${replyTargetPage}`
                          : "Note"}
                    </span>
                  </span>
                  <span className="block truncate text-[12px] leading-[1.35] text-foreground/78">
                    {replyTargetText}
                  </span>
                </span>
              </button>
            )}
            <p className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.48] text-foreground">
              <span>{entry.text}</span>
              <span className="float-right ml-3 mt-[4px] select-none text-[10.5px] tabular-nums text-muted-foreground/75">
                {isEdited ? "edited · " : ""}
                {hasPage ? `p. ${entry.location.page} · ` : ""}
                {time}
              </span>
            </p>
          </article>
        ) : (
          <article
            ref={articleRef}
            data-lift-preview
            data-stream-entry={entry.id}
            style={{ ["--entry-ink" as string]: ink } as CSSProperties}
            className={cn(
              "origin-center w-full rounded-[18px] bg-background p-2 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.85),0_1px_2.5px_rgba(16,15,15,0.03)] transition-shadow duration-700 dark:bg-[color-mix(in_srgb,var(--card)_94%,white_6%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.08)]",
              isRestored && "ring-1 ring-foreground/20",
              isFocused &&
                "ring-2 ring-foreground/30 shadow-[0_0_0_4px_color-mix(in_srgb,var(--foreground)_7%,transparent)]",
            )}
          >
            {/* Calm, non-ejecting ink-washed passage box */}
            <div className="relative overflow-hidden rounded-[10px] bg-[color-mix(in_srgb,var(--entry-ink)_10%,transparent)] py-2 pl-3.5 pr-3">
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 w-[3px] bg-[var(--entry-ink)]"
              />
              <p className="whitespace-pre-wrap break-words font-serif text-[14.5px] leading-[1.5] text-foreground/92">
                {entry.quote!.selectedText}
              </p>
            </div>

            {entry.text ? (
              <div className="px-2 pb-0.5 pt-2">
                <p className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.48] text-foreground">
                  {entry.text}
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground/75">
                  <span className="min-w-0 truncate">{metaLeft}</span>
                  {canJump && (
                    <button
                      type="button"
                      data-entry-jump={entry.id}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onJump(entry);
                      }}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground active:scale-95"
                    >
                      <span>
                        {hasPage ? `p. ${entry.location.page}` : "Go"}
                      </span>
                      <ArrowUpRight className="size-3 opacity-75" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 px-2 pb-0.5 pt-1.5 text-[11px] tabular-nums text-muted-foreground/75">
                <span className="min-w-0 truncate">{metaLeft}</span>
                {canJump && (
                  <button
                    type="button"
                    data-entry-jump={entry.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onJump(entry);
                    }}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground active:scale-95"
                  >
                    <span>{hasPage ? `p. ${entry.location.page}` : "Go"}</span>
                    <ArrowUpRight className="size-3 opacity-75" />
                  </button>
                )}
              </div>
            )}
          </article>
        )}
      </div>
    </div>
  );
});
