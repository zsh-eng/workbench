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
  useReducedMotionConfig,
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
  NotebookText,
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
} from "react";
import { createPortal } from "react-dom";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { useLiftMenu, type LiftMenuItem } from "@/components/ui/lift-menu";
import { showLiftToast } from "@/components/ui/lift-toast";
import { showUndoToast, type UndoToast } from "@/components/UndoToast";
import { InkStrokes } from "@/components/InkStrokes";
import { ReaderFooter } from "@/features/reader/footer";
import { ReaderHeader } from "@/features/reader/ReaderHeader";
import { describeDeletion } from "@/features/reader/hooks/use-notebook-deletion";
import type { ChapterEntry } from "@/features/reader/types";
import { useSmoothKeyboard } from "@/hooks/use-smooth-keyboard";
import { hapticTick } from "@/lib/haptics";
import type { HighlightColor } from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";
import {
  FauxKeyboard,
  KEYBOARD_HEIGHT,
  PHONE,
  useLabScreen,
  useScreenSize,
} from "../frames";
import {
  BOOK,
  CHAPTERS,
  CURRENT_CHAPTER,
  CURRENT_PAGE,
  PARAGRAPHS,
} from "../lab-content";
import {
  colorVar,
  EASE,
  EASE_SHEET,
  relativeDay,
  SPRING_CALM,
  SPRING_SNAP,
  useLabNotes,
  type LabColor,
  type LabNote,
} from "../lab-model";
import { LabPage, type PageMark } from "../LabPage";
import { ReaderSurface } from "../lab-ui";
import {
  seedDenseStreamNotes,
  streamChapterOf,
  streamChapterOrder,
} from "./stream-notebook-seed";

type StreamOrder = "time" | "chapter";
type KindFilter = "all" | "notes" | "highlights";

type StreamRow =
  | {
      kind: "header";
      key: string;
      sectionKey: string;
      label: string;
    }
  | {
      kind: "entry";
      key: string;
      sectionKey: string;
      sectionLabel: string;
      note: LabNote;
    };

type DeletionBatch = {
  entries: { kind: "note" | "highlight"; id: string; restore: () => void }[];
  toast: UndoToast;
};

const CHAPTER_ENTRIES: ChapterEntry[] = CHAPTERS.map((chapter, index) => ({
  index,
  spineItemId: chapter.id,
  href: `#${chapter.id}`,
  title: `Chapter ${chapter.numeral}. ${chapter.title}`,
}));
const CHAPTER_STARTS = CHAPTERS.map((chapter) => chapter.start);
const CHAPTER_INDEX = CHAPTERS.findIndex(
  (chapter) => chapter.id === CURRENT_CHAPTER,
);

const PUSH_TRANSITION = { duration: 0.42, ease: EASE_SHEET };
/**
 * Render up to 300 rows in direct native flow so flick-scrolling UP from the
 * bottom runs 100% on the GPU compositor (0 DOM mounts, 0 ResizeObserver
 * height jumps, 0 scrollTop adjustments). Switch to `@tanstack/react-virtual`
 * automatically for extreme 300+ row streams.
 */
const VIRTUALIZE_THRESHOLD = 300;
/** Max multiline textarea viewport height (exact 6 lines × 20px = 120px inside 10px top/bottom pill padding = 140px). */
const MAX_TEXTAREA_HEIGHT = 120;
/** Telegram-grade snappy send/confirm button pop (~140ms, zero sluggishness). */
const SEND_BUTTON_SPRING = springTransition(SPRINGS.sendButton);

/**
 * Telegram-iOS Liquid Glass surface tokens (GlassBackgroundComponent.swift):
 * ultra-low outer shadow opacity (~4.5%, wide soft blur) paired with a crisp
 * inner specular rim highlight so floating controls lift cleanly without heavy
 * borders or muddy drop shadows.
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

/** Floating sticky header pill (uses backdrop-blur since it floats over scrolling cards). */
const PILL_CLASS =
  "rounded-full bg-background/94 px-3 py-[3px] text-[11px] font-medium tracking-[0.01em] text-muted-foreground backdrop-blur-xl shadow-[inset_0_0.5px_0_rgba(255,255,255,0.9),0_0_0_0.5px_rgba(16,15,15,0.065),0_2px_10px_rgba(16,15,15,0.05)] dark:bg-[color-mix(in_srgb,var(--card)_86%,white_14%)]/94 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.18),0_2px_12px_rgba(0,0,0,0.34)]";

/** Inline section pill inside the scroll stream (no backdrop-filter -> 0 GPU readback passes while flicking). */
const INLINE_PILL_CLASS =
  "rounded-full bg-background/95 px-3 py-[3px] text-[11px] font-medium tracking-[0.01em] text-muted-foreground shadow-[inset_0_0.5px_0_rgba(255,255,255,0.9),0_0_0_0.5px_rgba(16,15,15,0.065),0_1px_4px_rgba(16,15,15,0.04)] dark:bg-[color-mix(in_srgb,var(--card)_86%,white_14%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.14),0_1px_4px_rgba(0,0,0,0.28)]";

const noop = () => {};

function dayGroupLabel(timestamp: number): string {
  const days = Math.floor((Date.now() - timestamp) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return relativeDay(timestamp);
}

function compactTime(timestamp: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return relativeDay(timestamp);
}

/** Text-length-aware row height estimator for jitter-free virtualization. */
function estimateRowHeight(row: StreamRow): number {
  if (row.kind === "header") return 34;
  const { quote, text } = row.note;
  if (!quote) {
    const lines = Math.max(1, Math.ceil((text.length + 14) / 38));
    const replyHead = row.note.replyToNoteId ? 48 : 0;
    return 24 + replyHead + lines * 22 + 8;
  }
  const quoteLines = Math.max(
    1,
    Math.ceil(quote.length / 42) + (quote.split("\n").length - 1),
  );
  const noteLines = text ? Math.max(1, Math.ceil(text.length / 44)) : 0;
  return 56 + quoteLines * 22 + (noteLines ? 12 + noteLines * 21 : 0) + 8;
}

/**
 * Stream Notebook:
 * - Virtualized with `@tanstack/react-virtual` for 60/120fps performance across
 *   dense 100+ highlight notebooks (28 chapters, 21 days, 600-char passages).
 * - Telegram-style sticky-fading Date / Chapter floating header with smooth
 *   push-off collision and 1.1s idle fade-out (`ChatMessageDateHeader.swift`).
 * - Telegram `animateRemoved` shrink + smooth sibling reflow collapse on Delete,
 *   paired with Reader's batched countdown `showUndoToast` and bloom-in Undo.
 * - Symmetric transform-free-at-rest FLIP keyboard lockstep (`0.0px` drift),
 *   Reader `useLiftMenu` long-press, and elastic swipe-left-to-reply.
 */
export function StreamNotebook() {
  const { bare, theme } = useLabScreen();
  const { width: screenWidth } = useScreenSize();
  const reduced = useReducedMotionConfig();
  const { notes, add, update, remove } = useLabNotes(seedDenseStreamNotes);

  const [chrome, setChrome] = useState(true);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [order, setOrder] = useState<StreamOrder>("time");
  const [kind, setKind] = useState<KindFilter>("all");
  const kindRef = useRef(kind);
  kindRef.current = kind;
  const [inkFilter, setInkFilter] = useState<HighlightColor | null>(null);
  const inkFilterRef = useRef(inkFilter);
  inkFilterRef.current = inkFilter;
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    note: LabNote;
    x: number;
    y: number;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [replyTo, setReplyTo] = useState<LabNote | null>(null);
  const replyToRef = useRef(replyTo);
  replyToRef.current = replyTo;
  const [editingNote, setEditingNote] = useState<LabNote | null>(null);
  const editingNoteRef = useRef(editingNote);
  editingNoteRef.current = editingNote;
  const [editedIds, setEditedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [typing, setTyping] = useState(false);
  const typingRef = useRef(typing);
  typingRef.current = typing;
  const [jumpedNote, setJumpedNote] = useState<{
    id: string;
    page: number;
    key: number;
  } | null>(null);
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
  const [safeBottomPx, setSafeBottomPx] = useState(bare ? 14 : 28);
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
  const stashedDraftRef = useRef<string | null>(null);
  const deletionBatchRef = useRef<DeletionBatch | null>(null);
  const initAnchorUntilRef = useRef(0);
  const hideFloatingHeaderRef = useRef<() => void>(() => {});
  const kbYRef = useRef(0);

  const computeDockLift = useCallback(
    (keyboardHeight: number) =>
      computeKeyboardDockLift(keyboardHeight, KEYBOARD_HEIGHT, safeBottomPx),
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
    simulated: !bare,
    reducedMotion: Boolean(reduced),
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
    if (!bare) {
      animateKeyboardTo(KEYBOARD_HEIGHT);
    }
  }, [bare, animateKeyboardTo]);

  const closeKeyboard = useCallback(
    (velocity?: number) => {
      setTyping(false);
      inputRef.current?.blur();
      if (!bare) {
        animateKeyboardTo(0, velocity);
      }
    },
    [bare, animateKeyboardTo],
  );

  // progress: 0 = Book visible, 1 = Notebook pushed full-screen.
  const progress = useMotionValue(0);
  const width = screenWidth || PHONE.width;
  const notebookX = useTransform(progress, (value) => (1 - value) * width);
  const pageX = useTransform(progress, (value) => -value * width * 0.28);
  const scrimOpacity = useTransform(progress, (value) => value * 0.1);
  const edgeShadowOpacity = useTransform(
    progress,
    [0, 0.08, 0.94, 1],
    [0, 1, 1, 0],
  );

  const animateProgress = useCallback(
    (target: number, onComplete?: () => void) => {
      if (reduced) {
        progress.set(target);
        onComplete?.();
        return;
      }
      animate(progress, target, {
        ...PUSH_TRANSITION,
        onComplete,
      });
    },
    [progress, reduced],
  );

  const pushOpen = useCallback(() => {
    initAnchorUntilRef.current = performance.now() + 260;
    setMounted(true);
    setOpen(true);
    animateProgress(1);
  }, [animateProgress]);

  const popClose = useCallback(() => {
    pendingNoteJumpRef.current = null;
    closeKeyboard();
    setMenuOpen(false);
    setContextMenu(null);
    setReplyTo(null);
    if (editingNote) {
      setEditingNote(null);
      if (stashedDraftRef.current !== null) {
        setDraft(stashedDraftRef.current);
        stashedDraftRef.current = null;
      }
    }
    setOpen(false);
    animateProgress(0, () => {
      pinnedScroll.reset();
      scrolledAwayRef.current = false;
      kbYRef.current = 0;
      setKeyboardHeight(0);
      setMounted(false);
    });
  }, [
    animateProgress,
    closeKeyboard,
    editingNote,
    pinnedScroll,
    setKeyboardHeight,
  ]);

  // Trigger a brief GPU sibling-reflow window only during Delete / Undo so
  // normal scrolling keeps 0ms latency while deleted/restored gaps glide smoothly.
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
      window.clearTimeout(reflowTimerRef.current);
      window.clearTimeout(restoreClearTimerRef.current);
      window.clearTimeout(focusNoteTimerRef.current);
      window.clearTimeout(justSentTimerRef.current);
      cancelAnimationFrame(headerScrollRafRef.current);
    },
    [],
  );

  // O(1) lookup so note-to-note reply headers reflect live parent edits and
  // detect deleted parents without extra Dexie indexes.
  const noteById = useMemo(
    () => new Map(notes.map((note) => [note.id, note])),
    [notes],
  );
  const noteByIdRef = useRef(noteById);
  noteByIdRef.current = noteById;

  // Filtered and ordered entries
  const visibleNotes = useMemo(() => {
    const filtered = notes.filter((note) => {
      if (kind === "notes" && !note.text.trim()) return false;
      if (kind === "highlights" && !note.quote) return false;
      if (inkFilter && note.color !== inkFilter) return false;
      return true;
    });
    if (order === "chapter") {
      return [...filtered].sort((a, b) => {
        const chDiff =
          streamChapterOrder(a.chapter) - streamChapterOrder(b.chapter);
        if (chDiff !== 0) return chDiff;
        if (a.page !== b.page) return a.page - b.page;
        return a.createdAt - b.createdAt;
      });
    }
    return [...filtered].sort((a, b) => a.createdAt - b.createdAt);
  }, [notes, kind, inkFilter, order]);

  // Flat virtualized list of inline section headers + stream entries
  const rows = useMemo<StreamRow[]>(() => {
    const out: StreamRow[] = [];
    let currentSection = "";
    for (const note of visibleNotes) {
      const sectionKey =
        order === "chapter" ? note.chapter : dayGroupLabel(note.createdAt);
      const chapter = streamChapterOf(note.chapter);
      const label =
        order === "chapter"
          ? `Ch. ${chapter.numeral} · ${chapter.title}`
          : sectionKey;
      if (sectionKey !== currentSection) {
        currentSection = sectionKey;
        out.push({
          kind: "header",
          key: `hdr:${sectionKey}:${out.length}`,
          sectionKey,
          label,
        });
      }
      out.push({
        kind: "entry",
        key: note.id,
        sectionKey,
        sectionLabel: label,
        note,
      });
    }
    return out;
  }, [visibleNotes, order]);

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

  // Shared headless Telegram-style sticky-fading Date / Chapter header (@workbench/elements/stream-motion)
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
    deps: [rows, screenWidth],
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

  // Open cleanly anchored at the newest entry at the bottom in Stream mode.
  useLayoutEffect(() => {
    if (!mounted) return;
    stickyHeader.resetInstant();
    if (order === "time") {
      initAnchorUntilRef.current = useVirtual ? performance.now() + 260 : 0;
      scrollToBottom(false);
    } else {
      initAnchorUntilRef.current = 0;
      scroller.current?.scrollTo({ top: 0, behavior: "instant" });
      setScrolledAway(false);
    }
  }, [
    mounted,
    order,
    useVirtual,
    scrollToBottom,
    setScrolledAway,
    stickyHeader,
  ]);

  // While initial bottom rows finish measuring in virtualized mode, keep pinned.
  useLayoutEffect(() => {
    if (!mounted || !useVirtual || order !== "time") return;
    if (performance.now() < initAnchorUntilRef.current) {
      const el = scroller.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [mounted, useVirtual, order, totalVirtualHeight]);

  const hasBanner = Boolean(editingNote || replyTo);
  const effectiveComposerHeight = composerHeight + (hasBanner ? 60 : 0);

  // Track the exact composer dock height (single-line & multi-line).
  // The Reply/Edit banner floats above the pill on the GPU so opening/closing
  // it never reflows the focused `<textarea>` (preventing iOS caret jump).
  useLayoutEffect(() => {
    const node = composerDockRef.current;
    if (!mounted || !node) return;
    const measure = () => {
      // Use unscaled layout height (`offsetHeight`) so FitScale CSS transforms
      // inside PhoneFrame never under-report composer height.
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

  // Synchronously shift scrollTop by the composer height delta RIGHT AFTER
  // React commits the matching `paddingBottom` to `scroller.current`, using
  // `preResizeScrollTopRef` captured before commit so shrinking `paddingBottom`
  // never double-subtracts when the browser clamps `scrollTop`.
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

  // Telegram outgoing message send flight (`ChatMessageTransitionNode.swift`):
  // Synchronously launches the newly mounted bubble straight out of the composer
  // pill while gliding existing siblings upward on `SPRINGS.sendVertical`.
  useLayoutEffect(() => {
    if (!mounted || order !== "time" || !justSentId) return;
    const el = scroller.current;
    const origin = sendOriginRef.current;
    sendOriginRef.current = null;
    const wasAtBottom = sendWasAtBottomRef.current;
    sendWasAtBottomRef.current = false;

    if (el && wasAtBottom && !useVirtualRef.current) {
      el.scrollTop = el.scrollHeight;
      const cardEl = el.querySelector<HTMLElement>(
        `[data-stream-entry="${CSS.escape(justSentId)}"]`,
      );
      if (cardEl) {
        const rowEl = cardEl.closest<HTMLElement>("[data-entry-row]");
        const insertedH = rowEl ? rowEl.offsetHeight : cardEl.offsetHeight + 8;
        // Measure and launch the outgoing bubble BEFORE applying the parent
        // list lift so `getBoundingClientRect()` reads the true resting target.
        animateMessageSend(cardEl, origin, {
          reducedMotion: Boolean(reduced),
          parentOffsetY: insertedH,
        });
        animateStreamInsert(listContainerRef.current, insertedH, {
          reducedMotion: Boolean(reduced),
        });
        return;
      }
    }

    const frame = requestAnimationFrame(() => {
      scrollToBottom(true);
      const node = scroller.current?.querySelector<HTMLElement>(
        `[data-stream-entry="${CSS.escape(justSentId)}"]`,
      );
      if (node) {
        animateMessageSend(node, origin, { reducedMotion: Boolean(reduced) });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [mounted, order, justSentId, reduced, scrollToBottom]);

  // Auto-size textarea cleanly from 20px (1 line) up to MAX_TEXTAREA_HEIGHT
  // (exact 6 lines × 20px inside 10px top/bottom capsule padding = 140px),
  // switching to internal scroll only past 6 lines with crisp clipping.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!mounted || !el) return;
    el.style.height = "20px";
    const natural = el.scrollHeight;
    const clamped = Math.min(Math.max(natural, 20), MAX_TEXTAREA_HEIGHT);
    el.style.height = `${clamped}px`;
    el.style.overflowY = natural > MAX_TEXTAREA_HEIGHT ? "auto" : "hidden";
  }, [draft, mounted, screenWidth]);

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
    if (!replyToRef.current) return;
    capturePreResizeScroll();
    setReplyTo(null);
  }, [capturePreResizeScroll]);

  const cancelEditing = useCallback(() => {
    if (!editingNoteRef.current) return;
    capturePreResizeScroll();
    setEditingNote(null);
    if (stashedDraftRef.current !== null) {
      setDraft(stashedDraftRef.current);
      stashedDraftRef.current = null;
    } else {
      setDraft("");
    }
  }, [capturePreResizeScroll]);

  const handleSend = useCallback(() => {
    const trimmed = draft.trim();
    if (editingNote) {
      // Standalone thoughts require non-empty text; highlights allow clearing note text.
      if (!trimmed && !editingNote.quote) return;
      capturePreResizeScroll();
      const el = scroller.current;
      const wasNearBottom =
        Boolean(el) &&
        order === "time" &&
        el!.scrollHeight - el!.scrollTop - el!.clientHeight < 48;
      update(editingNote.id, { text: trimmed });
      setEditedIds((prev) => new Set(prev).add(editingNote.id));
      setRestoredIds(new Set([editingNote.id]));
      window.clearTimeout(restoreClearTimerRef.current);
      restoreClearTimerRef.current = window.setTimeout(() => {
        setRestoredIds(new Set());
      }, 850);
      setEditingNote(null);
      if (stashedDraftRef.current !== null) {
        setDraft(stashedDraftRef.current);
        stashedDraftRef.current = null;
      } else {
        setDraft("");
      }
      if (wasNearBottom) {
        requestAnimationFrame(() => {
          const node = scroller.current;
          if (node) node.scrollTop = node.scrollHeight;
        });
      }
      return;
    }
    if (!trimmed) return;
    const target = replyTo;
    const isHighlightReply = Boolean(target?.quote);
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
          isReply: Boolean(target),
        }
      : null;
    const el = scroller.current;
    sendWasAtBottomRef.current =
      Boolean(el) &&
      order === "time" &&
      !useVirtualRef.current &&
      el!.scrollHeight - el!.scrollTop - el!.clientHeight < 80;
    const createdId = add(
      isHighlightReply && target
        ? {
            chapter: target.chapter,
            page: target.page,
            color: target.color,
            quote: target.quote,
            text: trimmed,
            range: target.range,
          }
        : {
            chapter: CURRENT_CHAPTER,
            page: CURRENT_PAGE,
            color: "invisible" as LabColor,
            quote: null,
            text: trimmed,
            range: null,
            ...(target
              ? {
                  replyToNoteId: target.id,
                  replyPreview: target.text.trim().slice(0, 160),
                  replyToPage: target.page,
                }
              : {}),
          },
    );
    setDraft("");
    setReplyTo(null);
    sendPinUntilRef.current = performance.now() + 360;
    setJustSentId(createdId);
    window.clearTimeout(justSentTimerRef.current);
    justSentTimerRef.current = window.setTimeout(() => {
      setJustSentId(null);
    }, 520);
    if (order !== "time") setOrder("time");
    if (kind === "highlights") setKind("all");
    if (inkFilter && isHighlightReply && target && target.color !== inkFilter) {
      setInkFilter(null);
    }
    if (inkFilter && !isHighlightReply) setInkFilter(null);
  }, [
    draft,
    editingNote,
    capturePreResizeScroll,
    update,
    replyTo,
    add,
    order,
    kind,
    inkFilter,
  ]);

  const handleStartEdit = useCallback(
    (note: LabNote) => {
      setMenuOpen(false);
      setContextMenu(null);
      setReplyTo(null);
      if (!editingNote) {
        stashedDraftRef.current = draftRef.current;
      }
      setEditingNote(note);
      setDraft(note.text);
      const input = inputRef.current;
      if (input) {
        input.focus();
        // Place caret at the end of the note text once value paints.
        const end = note.text.length;
        requestAnimationFrame(() => {
          input.setSelectionRange(end, end);
        });
      }
      openKeyboard();
    },
    [editingNote, openKeyboard],
  );

  const handleStartReply = useCallback(
    (note: LabNote) => {
      setMenuOpen(false);
      setContextMenu(null);
      if (editingNote) {
        setEditingNote(null);
        if (stashedDraftRef.current !== null) {
          setDraft(stashedDraftRef.current);
          stashedDraftRef.current = null;
        }
      }
      setReplyTo(note);
      // Focus synchronously inside the user gesture so iOS Safari opens the
      // software keyboard reliably (deferring to rAF is blocked by WebKit).
      inputRef.current?.focus();
      openKeyboard();
    },
    [editingNote, openKeyboard],
  );

  const handleCopy = useCallback((note: LabNote) => {
    const content = [note.quote, note.text].filter(Boolean).join("\n\n");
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

  /**
   * Telegram-style Delete + Batched Reader UndoToast:
   * 1. Card plays Telegram `animateRemoved` (150ms scale-down + fade).
   * 2. Sibling virtual rows smoothly glide together (`reflowing` GPU transform).
   * 3. Batched `showUndoToast` shows live countdown ("Highlight deleted",
   *    updating in place to "2 highlights deleted" on rapid deletions).
   * 4. Tapping Undo smoothly parts siblings, blooms restored card(s) back into
   *    their exact original indices with a brief focus ring, and updates the
   *    toast in place to "✓ Restored".
   */
  const handleDelete = useCallback(
    (note: LabNote) => {
      setContextMenu(null);
      if (replyTo?.id === note.id) cancelReply();
      if (editingNote?.id === note.id) cancelEditing();
      if (deletingIds.has(note.id)) return;

      const entryKind: "note" | "highlight" = note.quote ? "highlight" : "note";
      const commitDelete = () => {
        triggerReflow();
        const restore = remove(note.id);
        setDeletingIds((prev) => {
          if (!prev.has(note.id)) return prev;
          const next = new Set(prev);
          next.delete(note.id);
          return next;
        });

        const record = { kind: entryKind, id: note.id, restore };
        const active = deletionBatchRef.current;
        if (active?.toast.offering) {
          active.entries.push(record);
          active.toast.update(describeDeletion(active.entries));
          return;
        }

        const batch: DeletionBatch = {
          entries: [record],
          toast: null as unknown as UndoToast,
        };
        batch.toast = showUndoToast({
          message: describeDeletion(batch.entries),
          onUndo: () => {
            if (deletionBatchRef.current === batch) {
              deletionBatchRef.current = null;
            }
            triggerReflow();
            const el = scroller.current;
            const wasNearBottom =
              Boolean(el) &&
              order === "time" &&
              el!.scrollHeight - el!.scrollTop - el!.clientHeight < 64;
            const restored = new Set<string>();
            for (const item of [...batch.entries].reverse()) {
              restored.add(item.id);
              item.restore();
            }
            setRestoredIds(restored);
            if (wasNearBottom) {
              requestAnimationFrame(() => scrollToBottom(true));
            }
            window.clearTimeout(restoreClearTimerRef.current);
            restoreClearTimerRef.current = window.setTimeout(() => {
              setRestoredIds(new Set());
            }, 900);
            batch.toast.done("Restored");
          },
          onEnd: () => {
            if (deletionBatchRef.current === batch) {
              deletionBatchRef.current = null;
            }
          },
        });
        deletionBatchRef.current = batch;
      };

      if (reduced) {
        commitDelete();
        return;
      }

      setDeletingIds((prev) => new Set(prev).add(note.id));
      window.setTimeout(commitDelete, useVirtualRef.current ? 155 : 265);
    },
    [
      deletingIds,
      editingNote,
      cancelEditing,
      remove,
      replyTo,
      cancelReply,
      reduced,
      triggerReflow,
      order,
      scrollToBottom,
    ],
  );

  const handleJumpToNote = useCallback(
    (targetId: string) => {
      setContextMenu(null);
      const hasKeyboardInset = pinnedScroll.hasActiveInset();
      if (typingRef.current) closeKeyboard();

      // If an active filter currently hides the parent note, clear it first so
      // the scroll target is mounted before we scroll to it.
      const parentColor = noteByIdRef.current.get(targetId)?.color;
      const clearKind = kindRef.current === "highlights";
      const clearInk =
        inkFilterRef.current !== null && parentColor !== inkFilterRef.current;
      if (clearKind) setKind("all");
      if (clearInk) setInkFilter(null);

      const scrollAndFlash = () => {
        const el = scroller.current;
        if (!el) return;
        if (useVirtualRef.current) {
          const rowIndex = rowsRef.current.findIndex(
            (r) => r.kind === "entry" && r.note.id === targetId,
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

      // Defer the jump until `handleKeyboardEnd(0)` finishes clearing
      // `--kb-top-comp` and `trackRef`'s FLIP transform so closing the
      // keyboard never cancels or shifts the smooth scroll off-target.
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
    (note: LabNote) => {
      setContextMenu(null);
      const recentlyDismissed =
        performance.now() - pinnedScroll.getLastDismissAt() < 320;
      if (typing || kbYRef.current > 2 || recentlyDismissed) {
        if (typing) closeKeyboard();
        return;
      }
      setJumpedNote({ id: note.id, page: note.page, key: Date.now() });
      popClose();
    },
    [typing, closeKeyboard, pinnedScroll, popClose],
  );

  // Shared headless left-edge & full-screen swipe-right-to-pop (@workbench/elements/stream-motion)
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
    onDismiss: popClose,
    onCancel: () => animateProgress(1),
  });

  const marks = useMemo<PageMark[]>(
    () =>
      notes
        .filter((note) => note.range)
        .map((note) => ({
          id: note.id,
          paragraph: note.range!.paragraph,
          start: note.range!.start,
          end: note.range!.end,
          color: note.color,
          noted: Boolean(note.text),
          pulse: jumpedNote?.id === note.id ? jumpedNote.key : undefined,
        })),
    [notes, jumpedNote],
  );

  const activeFilterCount =
    (order === "chapter" ? 1 : 0) +
    (kind !== "all" ? 1 : 0) +
    (inkFilter ? 1 : 0);

  const subtitle = useMemo(() => {
    const countLabel = `${visibleNotes.length} ${visibleNotes.length === 1 ? "entry" : "entries"}`;
    if (order === "chapter") return `By chapter · ${countLabel}`;
    if (kind !== "all") {
      return `${kind === "notes" ? "Notes" : "Highlights"} · ${countLabel}`;
    }
    return countLabel;
  }, [visibleNotes.length, order, kind]);

  const trimmedDraft = draft.trim();
  const canSubmit = editingNote
    ? (trimmedDraft.length > 0 || Boolean(editingNote.quote)) &&
      trimmedDraft !== editingNote.text.trim()
    : trimmedDraft.length > 0;
  const showActionButton = Boolean(editingNote) || trimmedDraft.length > 0;

  // Shared headless interactive keyboard dismiss drag (@workbench/elements/keyboard)
  const composerDragHandlers = useInteractiveKeyboardDismiss({
    enabled: typing,
    nativeKeyboard: bare,
    keyboardHeight: KEYBOARD_HEIGHT,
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
    (targetNote: LabNote, clientX: number, clientY: number) => {
      const vw = typeof window !== "undefined" ? window.innerWidth : 393;
      const vh = typeof window !== "undefined" ? window.innerHeight : 852;
      setMenuOpen(false);
      setContextMenu({
        note: targetNote,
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

  const virtualItems = useVirtual ? virtualizer.getVirtualItems() : [];

  return (
    <div className="relative size-full overflow-hidden bg-background">
      {/* ── Base layer: Authentic Book page + Reader chrome ── */}
      <motion.div
        style={{ x: pageX }}
        className="relative size-full bg-background"
        onClick={() => {
          if (!open) setChrome((shown) => !shown);
        }}
      >
        <ReaderSurface pageNumber={false} chapterTitle={false}>
          {(pageStyle) => (
            <LabPage
              paragraphs={PARAGRAPHS}
              marks={marks}
              style={pageStyle}
              selectable={false}
            />
          )}
        </ReaderSurface>

        {/* Authentic ReaderHeader + ReaderFooter matching production mobile wiring */}
        <ReaderBookChrome
          visible={chrome}
          bare={bare}
          noteCount={notes.length}
          onOpenNotebook={pushOpen}
        />

        {/* Quiet floating glass toast when returning to a highlight */}
        <AnimatePresence>
          {jumpedNote && !open && (
            <motion.div
              key={jumpedNote.key}
              data-jump-toast
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.96 }}
              transition={SPRING_CALM}
              className={cn(
                "pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-foreground",
                GLASS_SURFACE,
              )}
              style={{ top: "calc(var(--safe-top) + 56px)" }}
            >
              Jumped to p. {jumpedNote.page}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Gentle iOS scrim over the book during push */}
        {mounted && (
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-30 bg-black"
            style={{ opacity: scrimOpacity }}
          />
        )}
      </motion.div>

      {/* ── Pushed layer: Virtualized Telegram-inspired Literary Notebook Stream ── */}
      {mounted && (
        <motion.div style={{ x: notebookX }} className="absolute inset-0 z-40">
          {/* Wide, ultra-soft feathered left-edge shadow only while moving */}
          <motion.div
            aria-hidden
            style={{
              opacity: edgeShadowOpacity,
              background:
                "linear-gradient(to left, rgba(0,0,0,0.065) 0%, rgba(0,0,0,0.025) 38%, transparent 100%)",
              maskImage: !bare
                ? "linear-gradient(to bottom, transparent 0%, black 48px, black calc(100% - 48px), transparent 100%)"
                : undefined,
            }}
            className="pointer-events-none absolute inset-y-0 -left-7 w-7"
          />

          <section
            ref={setNotebookEl}
            aria-label="Notebook"
            data-stream-notebook
            className={cn(
              "relative flex size-full flex-col overflow-clip bg-[var(--stream-canvas)] [--stream-canvas:color-mix(in_srgb,var(--background)_93.5%,var(--foreground)_6.5%)] dark:[--stream-canvas:var(--background)]",
              !bare && "rounded-[54px]",
            )}
          >
            {/* Interactive left-edge swipe-back gesture strip (inset clear of header Back button and composer) */}
            <div
              data-edge-swipe
              {...edgeHandlers}
              style={{
                top: "calc(var(--safe-top) + 56px)",
                bottom: `${effectiveComposerHeight + 16}px`,
              }}
              className="absolute left-0 z-40 w-6 touch-pan-y"
            />

            {/* ── Virtualized Scrollable Stream (stationary scroller; GPU transform on trackRef) ── */}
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
              className="flex-1 touch-pan-y overflow-y-auto px-3.5 [overflow-anchor:none]"
              style={{
                paddingTop:
                  "calc(var(--safe-top) + 64px + var(--kb-top-comp, 0px))",
                paddingBottom: `calc(${effectiveComposerHeight + 18}px + var(--kb-bottom-comp, 0px))`,
              }}
            >
              <div
                ref={trackRef}
                className="mx-auto flex min-h-full max-w-[460px] flex-col justify-end"
              >
                {rows.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center py-20 text-center">
                    <p className="text-[14px] font-medium text-foreground/80">
                      No matching entries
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
                      Show all entries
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
                          const parent = row.note.replyToNoteId
                            ? noteById.get(row.note.replyToNoteId)
                            : undefined;
                          const replyTargetText = row.note.replyToNoteId
                            ? (parent?.text ?? row.note.replyPreview ?? "")
                            : null;
                          const replyTargetDeleted = Boolean(
                            row.note.replyToNoteId && !parent,
                          );
                          const replyTargetPage =
                            parent?.page ?? row.note.replyToPage ?? null;
                          return (
                            <StreamEntry
                              key={row.key}
                              note={row.note}
                              theme={theme}
                              isNew={row.note.id === justSentId}
                              isDeleting={deletingIds.has(row.note.id)}
                              isRestored={restoredIds.has(row.note.id)}
                              isFocused={focusedNoteId === row.note.id}
                              isEdited={editedIds.has(row.note.id)}
                              replyTargetText={replyTargetText}
                              replyTargetPage={replyTargetPage}
                              replyTargetDeleted={replyTargetDeleted}
                              disableLift={typing}
                              collapseOnDelete
                              reducedMotion={Boolean(reduced)}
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
                              const parent = row.note.replyToNoteId
                                ? noteById.get(row.note.replyToNoteId)
                                : undefined;
                              const replyTargetText = row.note.replyToNoteId
                                ? (parent?.text ?? row.note.replyPreview ?? "")
                                : null;
                              const replyTargetDeleted = Boolean(
                                row.note.replyToNoteId && !parent,
                              );
                              const replyTargetPage =
                                parent?.page ?? row.note.replyToPage ?? null;
                              return (
                                <StreamEntry
                                  note={row.note}
                                  theme={theme}
                                  isNew={row.note.id === justSentId}
                                  isDeleting={deletingIds.has(row.note.id)}
                                  isRestored={restoredIds.has(row.note.id)}
                                  isFocused={focusedNoteId === row.note.id}
                                  isEdited={editedIds.has(row.note.id)}
                                  replyTargetText={replyTargetText}
                                  replyTargetPage={replyTargetPage}
                                  replyTargetDeleted={replyTargetDeleted}
                                  disableLift={typing}
                                  collapseOnDelete={false}
                                  reducedMotion={Boolean(reduced)}
                                  onJump={handleJump}
                                  onJumpToNote={handleJumpToNote}
                                  onEdit={handleStartEdit}
                                  onReply={handleStartReply}
                                  onCopy={handleCopy}
                                  onDelete={handleDelete}
                                  onDesktopContextMenu={
                                    handleDesktopContextMenu
                                  }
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

            {/* ── Top Progressive EdgeEffect + Floating Glass Navigation Controls ── */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 z-30"
              style={{
                height: "calc(var(--safe-top) + 88px)",
                background:
                  "linear-gradient(to bottom, var(--stream-canvas) 0%, color-mix(in srgb, var(--stream-canvas) 92%, transparent) 60%, transparent 100%)",
              }}
            />

            {/* ── Telegram Sticky-Fading Date / Chapter Header (ChatMessageDateHeader.swift) ── */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 z-[32] flex justify-center overflow-hidden px-4"
              style={{ top: "calc(var(--safe-top) + 60px)", height: "32px" }}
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

            <header
              className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between px-3 pb-2"
              style={{ paddingTop: "calc(var(--safe-top) + 8px)" }}
            >
              {/* Left: 40×40 circular glass Back button */}
              <button
                type="button"
                data-notebook-back
                aria-label="Back to book"
                onClick={popClose}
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
                  style={{ top: "calc(var(--safe-top) + 56px)" }}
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

            {/* ── Bottom Progressive EdgeEffect (tracks composer 1:1 via GPU dockY) ── */}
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

            {/* ── Floating 40×40 Glass Scroll-to-Bottom Button (isolated state: 0 parent re-renders on scroll) ── */}
            <ScrollToBottomButton
              enabled={order === "time"}
              composerHeight={effectiveComposerHeight}
              dockY={dockY}
              bindVisibility={setScrollAwayVisRef}
              onClick={handleScrollToBottomClick}
            />

            {/* ── Telegram-Grade Floating Glass Composer (locked 1:1 to keyboard kbY) ── */}
            <motion.div
              ref={composerDockRef}
              className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-3 pt-1 will-change-transform"
              style={{
                y: dockY,
                paddingBottom: "max(var(--safe-bottom), 14px)",
              }}
            >
              {/* Detached floating Reply / Edit glass bar: pure GPU transform+opacity
                  so opening/closing never reflows the focused <textarea> or jumps iOS caret */}
              <AnimatePresence initial={false}>
                {(editingNote || replyTo) && (
                  <motion.div
                    key={
                      editingNote
                        ? `edit:${editingNote.id}`
                        : `reply:${replyTo!.id}`
                    }
                    data-reply-banner={replyTo ? "true" : undefined}
                    data-edit-banner={editingNote ? "true" : undefined}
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
                    {(() => {
                      const target = editingNote ?? replyTo!;
                      const isEdit = Boolean(editingNote);
                      const accent =
                        target.color === "invisible"
                          ? isEdit
                            ? "var(--foreground)"
                            : "var(--muted-foreground)"
                          : colorVar(target.color);
                      const heading = isEdit
                        ? target.text.trim()
                          ? `Editing note · p. ${target.page}`
                          : `Add note · p. ${target.page}`
                        : target.quote
                          ? `Replying to p. ${target.page}`
                          : `Replying to note · p. ${target.page}`;
                      const preview = isEdit
                        ? target.text.trim() || target.quote || ""
                        : (target.quote ?? target.text);
                      return (
                        <div
                          style={{ "--reply-ink": accent } as CSSProperties}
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
                              {isEdit && <Pencil className="size-2.5" />}
                              <span>{heading}</span>
                            </div>
                            <p
                              className={cn(
                                "truncate text-[12.5px] leading-[1.35] text-foreground/85",
                                !isEdit && target.quote && "font-serif italic",
                              )}
                            >
                              {preview}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={isEdit ? "Cancel edit" : "Cancel reply"}
                            onPointerDown={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                              if (isEdit) cancelEditing();
                              else cancelReply();
                            }}
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      );
                    })()}
                  </motion.div>
                )}
              </AnimatePresence>

              <div
                ref={composerPillRef}
                data-composer-pill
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
                    value={draft}
                    placeholder={
                      editingNote
                        ? "Edit note…"
                        : replyTo
                          ? `Reply to p. ${replyTo.page}…`
                          : `Note on p. ${CURRENT_PAGE}…`
                    }
                    onFocus={() => openKeyboard()}
                    onBlur={() => {
                      if (bare) setTyping(false);
                    }}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        (event.metaKey || event.ctrlKey) &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        if (canSubmit) handleSend();
                        return;
                      }
                      if (event.key === "Escape") {
                        if (editingNote) cancelEditing();
                        else if (replyTo) cancelReply();
                      }
                    }}
                    className="block h-[20px] min-h-[20px] max-h-[120px] w-full resize-none bg-transparent py-0 pl-4 pr-[44px] text-[16px] leading-[20px] text-foreground placeholder:text-muted-foreground/65 focus:outline-none"
                  />

                  {/* Concentric 34×34 Telegram Send (↑) / Save Edit (✓) circle: crisp 140ms blur+scale pop */}
                  <AnimatePresence>
                    {showActionButton && (
                      <motion.button
                        key="send"
                        type="button"
                        data-stream-send
                        aria-label={editingNote ? "Save edit" : "Send note"}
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
                        onClick={handleSend}
                        className="absolute bottom-[3px] right-[3px] inline-flex size-[34px] items-center justify-center rounded-full bg-foreground text-background shadow-[0_1px_4px_rgba(0,0,0,0.16)] disabled:pointer-events-none"
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          {editingNote ? (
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

            {/* Desktop right-click fallback menu portaled above toasts (z-[95] > lift-toast z-90) */}
            {typeof document !== "undefined" &&
              createPortal(
                <AnimatePresence>
                  {contextMenu && (
                    <motion.div
                      key={contextMenu.note.id}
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
                        data-entry-context-menu
                        initial={{ opacity: 0, scale: 0.94, y: -4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE }}
                        style={{ left: contextMenu.x, top: contextMenu.y }}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => event.stopPropagation()}
                        className={cn(
                          theme,
                          "fixed w-[192px] overflow-hidden rounded-[16px] p-1.5",
                          GLASS_POPOVER,
                        )}
                      >
                        {contextMenu.note.quote && (
                          <button
                            type="button"
                            onClick={() => handleJump(contextMenu.note)}
                            className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06]"
                          >
                            <BookOpen className="size-4 text-muted-foreground" />
                            <span>Go to p. {contextMenu.note.page}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStartEdit(contextMenu.note)}
                          className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06]"
                        >
                          <Pencil className="size-4 text-muted-foreground" />
                          <span>
                            {contextMenu.note.text.trim() ? "Edit" : "Add note"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartReply(contextMenu.note)}
                          className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06]"
                        >
                          <CornerUpLeft className="size-4 text-muted-foreground" />
                          <span>Reply</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleCopy(contextMenu.note);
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
                          onClick={() => handleDelete(contextMenu.note)}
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

            {/* Simulated iOS keyboard locked 1:1 to the same kbY MotionValue */}
            <FauxKeyboard open={typing} kbY={kbY} />
          </section>
        </motion.div>
      )}
    </div>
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

/** Authentic Reader mobile header + chapter scrubber footer with floating Notebook pill. */
function ReaderBookChrome({
  visible,
  bare,
  noteCount,
  onOpenNotebook,
}: {
  visible: boolean;
  bare: boolean;
  noteCount: number;
  onOpenNotebook: () => void;
}) {
  const header = (
    <ReaderHeader
      chromeVisible={visible}
      bookTitle={BOOK.title}
      isMobile
      onBackToLibrary={noop}
      isMenuOpen={false}
      onOpenMenu={noop}
    />
  );

  const notebookPill = (
    <div
      className="flex justify-end px-4"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        data-open-notebook
        onClick={onOpenNotebook}
        className="pointer-events-auto inline-flex h-10 items-center gap-2 rounded-full bg-background px-3.5 text-[13.5px] font-medium text-foreground shadow-[inset_0_0.5px_0_rgba(255,255,255,0.95),0_0_0_0.5px_rgba(16,15,15,0.08),0_4px_20px_rgba(16,15,15,0.06),0_1px_3px_rgba(16,15,15,0.03)] transition-transform active:scale-95 dark:bg-[color-mix(in_srgb,var(--card)_86%,white_14%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.2),inset_0_0_0_0.5px_rgba(255,255,255,0.1),0_0_0_0.5px_rgba(0,0,0,0.5),0_6px_24px_rgba(0,0,0,0.34)]"
      >
        <NotebookText className="size-[15px] text-muted-foreground" />
        <span>Notebook</span>
        <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-foreground/[0.07] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-foreground dark:bg-white/[0.1]">
          <AnimatedNumber value={noteCount} />
        </span>
      </button>
    </div>
  );

  return (
    <>
      {bare ? (
        header
      ) : (
        <>
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-20 bg-background/88 backdrop-blur-xl"
            style={{ height: "var(--safe-top)" }}
            initial={false}
            animate={{ opacity: visible ? 1 : 0 }}
            transition={{ duration: 0.18 }}
          />
          <div
            className="pointer-events-none absolute inset-x-0 z-20 h-[110px] overflow-hidden"
            style={{ top: "var(--safe-top)" }}
          >
            {header}
          </div>
        </>
      )}
      <ReaderFooter
        chromeVisible={visible}
        isMobile
        currentPage={CURRENT_PAGE}
        totalPages={BOOK.pages}
        currentChapterIndex={CHAPTER_INDEX}
        currentChapterEndIndex={CHAPTER_INDEX}
        displayChapterIndex={CHAPTER_INDEX}
        isContentsOpen={false}
        chapterEntries={CHAPTER_ENTRIES}
        chapterStartPages={CHAPTER_STARTS}
        onScrubPreview={noop}
        onScrubCommit={noop}
        onGoToChapter={noop}
        onPrevChapter={noop}
        onOpenContents={noop}
        noteAccessory={notebookPill}
      />
    </>
  );
}

/**
 * Literary stream entry:
 * - Long-press (touch) lifts the entry over a blurred backdrop with Reader's
 *   Telegram-style `LiftMenu` (Go to page, Reply, Copy, Delete + Undo toast).
 * - Swipe-left (`←`) pulls an elastic Telegram reply badge and attaches the
 *   entry to the composer (conflict-free with left-edge swipe-back).
 * - Delete plays Telegram's crisp 150ms scale-down + fade (`animateRemoved`);
 *   Undo blooms the card back in with a brief subtle highlight ring.
 */
const StreamEntry = memo(function StreamEntry({
  note,
  theme,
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
  note: LabNote;
  theme: string;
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
  onJump: (note: LabNote) => void;
  onJumpToNote: (targetId: string) => void;
  onEdit: (note: LabNote) => void;
  onReply: (note: LabNote) => void;
  onCopy: (note: LabNote) => void;
  onDelete: (note: LabNote) => void;
  onDesktopContextMenu: (
    note: LabNote,
    clientX: number,
    clientY: number,
  ) => void;
}) {
  const isStandaloneThought = !note.quote;
  const ink =
    note.color === "invisible"
      ? "var(--muted-foreground)"
      : colorVar(note.color);
  const time = compactTime(note.createdAt);

  const rowWrapRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const replyBadgeRef = useRef<HTMLSpanElement>(null);

  // Telegram-style LiftMenu (identical press-shrink-lift physics to Library covers)
  const liftRef = useLiftMenu({
    label: note.quote
      ? `Actions for highlight on page ${note.page}`
      : `Actions for note on page ${note.page}`,
    disabled: disableLift || isDeleting,
    items: (): LiftMenuItem[] => {
      const list: LiftMenuItem[] = [];
      if (note.quote) {
        list.push({
          label: `Go to p. ${note.page}`,
          icon: BookOpen,
          when: "leaving",
          onSelect: () => onJump(note),
        });
      }
      list.push(
        {
          label: note.text.trim() ? "Edit" : "Add note",
          icon: Pencil,
          onSelect: () => onEdit(note),
        },
        {
          label: "Reply",
          icon: CornerUpLeft,
          onSelect: () => onReply(note),
        },
        {
          label: "Copy",
          icon: Copy,
          onSelect: () => onCopy(note),
        },
        { type: "separator" },
        {
          label: "Delete",
          icon: Trash2,
          destructive: true,
          onSelect: () => onDelete(note),
        },
      );
      return list;
    },
  });

  // Pure GPU WAAPI restore bloom ONLY on initial mount (outgoing send flight
  // is orchestrated by `animateMessageSend` + `animateStreamInsert` in StreamNotebook).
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
    if (article) {
      article.animate(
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
    }
    if (collapseOnDelete && wrap) {
      const h = wrap.offsetHeight;
      wrap.style.overflow = "hidden";
      wrap.animate(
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
  }, [isDeleting, collapseOnDelete, reducedMotion]);

  // Shared headless elastic swipe-left gesture (@workbench/elements/stream-motion)
  const { swiping, handlers: swipeHandlers } = useSwipeAction({
    targetRef: articleRef,
    badgeRef: replyBadgeRef,
    disabled: disableLift || isDeleting,
    onTrigger: () => onReply(note),
    onThreshold: hapticTick,
  });

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const pointerType = (event.nativeEvent as PointerEvent).pointerType;
      if (pointerType === "touch" || pointerType === "pen") return;
      event.preventDefault();
      event.stopPropagation();
      onDesktopContextMenu(note, event.clientX, event.clientY);
    },
    [note, onDesktopContextMenu],
  );

  return (
    <div ref={rowWrapRef} data-entry-row className="pb-2">
      <div
        ref={liftRef}
        {...swipeHandlers}
        onContextMenu={handleContextMenu}
        className={cn(
          "relative flex touch-pan-y select-none",
          isStandaloneThought ? "justify-end pl-8" : "pr-4",
        )}
      >
        {/* Lazily-mounted circular Reply badge: 0 DOM & 0 backdrop-blur at rest */}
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
            data-stream-entry={note.id}
            className={cn(
              theme,
              "origin-center max-w-full rounded-[18px] rounded-br-[6px] bg-[color-mix(in_srgb,var(--background)_88%,var(--highlighter-band)_12%)] px-3.5 py-2.5 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.65),0_1px_2px_rgba(16,15,15,0.028)] transition-shadow duration-700 dark:bg-[color-mix(in_srgb,var(--card)_86%,var(--highlighter-band)_14%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.06)]",
              isRestored && "ring-1 ring-foreground/20",
              isFocused &&
                "ring-2 ring-foreground/30 shadow-[0_0_0_4px_color-mix(in_srgb,var(--foreground)_7%,transparent)]",
            )}
          >
            {/* Compact sans-serif note-to-note reply header (distinct from serif book quotes) */}
            {note.replyToNoteId && replyTargetText !== null && (
              <button
                type="button"
                data-reply-jump={note.replyToNoteId}
                disabled={replyTargetDeleted}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!replyTargetDeleted && note.replyToNoteId) {
                    onJumpToNote(note.replyToNoteId);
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
                        : `Note · p. ${replyTargetPage ?? note.page}`}
                    </span>
                  </span>
                  <span className="block truncate text-[12px] leading-[1.35] text-foreground/78">
                    {replyTargetText}
                  </span>
                </span>
              </button>
            )}
            <p className="whitespace-pre-line text-[14.5px] leading-[1.48] text-foreground">
              {note.text}
              <span className="float-right ml-3 mt-[4px] select-none text-[10.5px] tabular-nums text-muted-foreground/75">
                {isEdited ? "edited · " : ""}p. {note.page} · {time}
              </span>
            </p>
          </article>
        ) : (
          <article
            ref={articleRef}
            data-lift-preview
            data-stream-entry={note.id}
            style={{ ["--entry-ink" as string]: ink } as CSSProperties}
            className={cn(
              theme,
              "origin-center w-full rounded-[18px] bg-background p-2 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.85),0_1px_2.5px_rgba(16,15,15,0.03)] transition-shadow duration-700 dark:bg-[color-mix(in_srgb,var(--card)_94%,white_6%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.08)]",
              isRestored && "ring-1 ring-foreground/20",
              isFocused &&
                "ring-2 ring-foreground/30 shadow-[0_0_0_4px_color-mix(in_srgb,var(--foreground)_7%,transparent)]",
            )}
          >
            {/* Calm, non-ejecting ink-washed passage box (supports multi-paragraph quotes) */}
            <div className="relative overflow-hidden rounded-[10px] bg-[color-mix(in_srgb,var(--entry-ink)_10%,transparent)] py-2 pl-3.5 pr-3">
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 w-[3px] bg-[var(--entry-ink)]"
              />
              <p className="whitespace-pre-line font-serif text-[14.5px] italic leading-[1.5] text-foreground/92">
                {note.quote}
              </p>
            </div>

            {note.text ? (
              <div className="px-2 pb-0.5 pt-2">
                <p className="whitespace-pre-line text-[14.5px] leading-[1.48] text-foreground">
                  {note.text}
                </p>
                <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground/75">
                  <span>
                    Ch. {streamChapterOf(note.chapter).numeral}
                    {isEdited ? " · edited" : ""} · {time}
                  </span>
                  <button
                    type="button"
                    data-entry-jump={note.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onJump(note);
                    }}
                    className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground active:scale-95"
                  >
                    <span>p. {note.page}</span>
                    <ArrowUpRight className="size-3 opacity-75" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between px-2 pb-0.5 pt-1.5 text-[11px] tabular-nums text-muted-foreground/75">
                <span>
                  Ch. {streamChapterOf(note.chapter).numeral} · {time}
                </span>
                <button
                  type="button"
                  data-entry-jump={note.id}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onJump(note);
                  }}
                  className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground active:scale-95"
                >
                  <span>p. {note.page}</span>
                  <ArrowUpRight className="size-3 opacity-75" />
                </button>
              </div>
            )}
          </article>
        )}
      </div>
    </div>
  );
});
