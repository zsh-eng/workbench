import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotionConfig,
  useTransform,
} from "motion/react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  CornerUpLeft,
  NotebookText,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { InkStrokes } from "@/components/InkStrokes";
import { ReaderFooter } from "@/features/reader/footer";
import { ReaderHeader } from "@/features/reader/ReaderHeader";
import type { ChapterEntry } from "@/features/reader/types";
import { useSmoothKeyboard } from "@/hooks/use-smooth-keyboard";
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
  chapterOf,
  CURRENT_CHAPTER,
  CURRENT_PAGE,
  PARAGRAPHS,
  seedNotes,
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

type StreamOrder = "time" | "chapter";
type KindFilter = "all" | "notes" | "highlights";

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

const noop = () => {};

function seedStreamNotes(): LabNote[] {
  const DAY = 24 * 60 * 60 * 1000;
  const base = seedNotes();
  return [
    ...base,
    {
      id: "seed-thought-scale",
      chapter: "ii",
      page: 16,
      color: "invisible",
      quote: null,
      text: "Notice how every size change happens right after Alice reaches for something she wants.",
      createdAt: Date.now() - 1.4 * DAY,
      range: null,
    },
    {
      id: "seed-thought-pace",
      chapter: "ii",
      page: 16,
      color: "invisible",
      quote: null,
      text: "Re-reading Chapter II slowly — the comedy hides how disorienting the hall really is.",
      createdAt: Date.now() - 0.008 * DAY,
      range: null,
    },
  ];
}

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

/**
 * Stream Notebook (v2, refined after studying Telegram-iOS):
 * - Authentic Reader header + chapter scrubber footer with a floating liquid-glass
 *   Notebook pill riding in `noteAccessory`.
 * - iOS Navigation Push (slides in from right, book parallax -28%, feathered edge
 *   shadow, interactive 1:1 left-edge swipe-back).
 * - Zero full-width borders: floating glass controls over progressive EdgeEffect
 *   fades, tonal card separation on a recessed parchment/obsidian canvas, tinted
 *   quote blocks, and an optically centered 40px Telegram-style floating composer
 *   with concentric 34px spring-in send button and inline highlight-reply support.
 */
export function StreamNotebook() {
  const { bare } = useLabScreen();
  const { width: screenWidth } = useScreenSize();
  const reduced = useReducedMotionConfig();
  const { notes, add } = useLabNotes(seedStreamNotes);

  const [chrome, setChrome] = useState(true);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [order, setOrder] = useState<StreamOrder>("time");
  const [kind, setKind] = useState<KindFilter>("all");
  const [inkFilter, setInkFilter] = useState<HighlightColor | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<LabNote | null>(null);
  const [typing, setTyping] = useState(false);
  const [scrolledAway, setScrolledAway] = useState(false);
  const [jumpedNote, setJumpedNote] = useState<{
    id: string;
    page: number;
    key: number;
  } | null>(null);
  const [justSentId, setJustSentId] = useState<string | null>(null);
  const [composerHeight, setComposerHeight] = useState(72);
  const [safeBottomPx, setSafeBottomPx] = useState(bare ? 14 : 28);
  const [notebookEl, setNotebookEl] = useState<HTMLElement | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const topCompRef = useRef(0);
  const streamRatioRef = useRef(1);
  const dragState = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    lastX: number;
    lastTime: number;
    velocity: number;
  } | null>(null);
  const kbDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    scrubbing: boolean;
    startKbY: number;
  } | null>(null);

  // Safe-area overlap absorbed smoothly as the keyboard rises from 0 -> K
  // (works identically for framed phones' 28px safe-bottom and real iPhone PWA's
  // ~34px home-indicator inset, landing 10px above the keyboard in both).
  const safeOverlap = Math.max(0, safeBottomPx - 10);
  const computeDockLift = useCallback(
    (keyboardHeight: number) => {
      if (keyboardHeight <= 0) return 0;
      const ratio = Math.min(keyboardHeight, KEYBOARD_HEIGHT) / KEYBOARD_HEIGHT;
      return Math.max(0, keyboardHeight - ratio * safeOverlap);
    },
    [safeOverlap],
  );

  // GPU transform lockstep + synchronous paddingTop/scrollTop compensation:
  // keeps 0.00px visual shift on open start and close settle, while animating
  // messages 1:1 with the keyboard on the compositor thread.
  const handleKeyboardStart = useCallback(
    (targetHeight: number) => {
      const el = scroller.current;
      if (!el) return;

      if (targetHeight > 0) {
        const targetLift = computeDockLift(targetHeight);
        if (Math.abs(targetLift - topCompRef.current) > 0.5) {
          const prevScrollHeight = el.scrollHeight;
          topCompRef.current = targetLift;
          streamRatioRef.current = 1;
          el.style.setProperty("--kb-top-comp", `${targetLift}px`);
          const delta = el.scrollHeight - prevScrollHeight;
          if (delta !== 0) el.scrollTop = Math.max(0, el.scrollTop + delta);
        }
        return;
      }

      // Closing toward 0: if a long list was scrolled near the very top while
      // the keyboard was open, shed the unreachable portion of topComp right
      // now (0.00px visual shift) so message 1 stays pinned under the header.
      if (topCompRef.current > 0) {
        const baseScrollHeight = el.scrollHeight - topCompRef.current;
        const overflows = baseScrollHeight > el.clientHeight + 1;
        if (overflows && el.scrollTop < topCompRef.current) {
          const liftNow = computeDockLift(kbYRef.current);
          if (liftNow > 0) {
            const nextTopComp = el.scrollTop;
            const removed = topCompRef.current - nextTopComp;
            topCompRef.current = nextTopComp;
            el.style.setProperty("--kb-top-comp", `${nextTopComp}px`);
            streamRatioRef.current = Math.max(
              0,
              (liftNow * streamRatioRef.current - removed) / liftNow,
            );
            return;
          }
        }
        streamRatioRef.current = 1;
      }
    },
    [computeDockLift],
  );

  const handleKeyboardEnd = useCallback((settledHeight: number) => {
    const el = scroller.current;
    if (settledHeight > 0) return;
    if (document.activeElement !== inputRef.current) {
      setTyping(false);
    }
    if (!el || topCompRef.current <= 0) return;
    const prevScrollHeight = el.scrollHeight;
    topCompRef.current = 0;
    streamRatioRef.current = 1;
    el.style.setProperty("--kb-top-comp", "0px");
    const delta = prevScrollHeight - el.scrollHeight;
    if (delta > 0) {
      el.scrollTop = Math.max(0, el.scrollTop - delta);
    }
  }, []);

  const kbYRef = useRef(0);
  const {
    kbY,
    animateTo: animateKeyboardTo,
    stop: stopKeyboardAnim,
  } = useSmoothKeyboard({
    container: notebookEl,
    simulated: !bare,
    reducedMotion: Boolean(reduced),
    onTransitionStart: handleKeyboardStart,
    onTransitionEnd: handleKeyboardEnd,
  });

  useEffect(() => {
    return kbY.on("change", (value) => {
      kbYRef.current = value;
    });
  }, [kbY]);

  const dockY = useTransform(kbY, (value) => -computeDockLift(value));
  const streamY = useTransform(
    kbY,
    (value) => -computeDockLift(value) * streamRatioRef.current,
  );

  const openKeyboard = useCallback(() => {
    setMenuOpen(false);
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
    setMounted(true);
    setOpen(true);
    animateProgress(1);
  }, [animateProgress]);

  const popClose = useCallback(() => {
    closeKeyboard();
    setMenuOpen(false);
    setReplyTo(null);
    setOpen(false);
    animateProgress(0, () => {
      topCompRef.current = 0;
      streamRatioRef.current = 1;
      setMounted(false);
    });
  }, [animateProgress, closeKeyboard]);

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
        if (a.page !== b.page) return a.page - b.page;
        return a.createdAt - b.createdAt;
      });
    }
    return [...filtered].sort((a, b) => a.createdAt - b.createdAt);
  }, [notes, kind, inkFilter, order]);

  const sections = useMemo(() => {
    const groups: { key: string; label: string; items: LabNote[] }[] = [];
    for (const note of visibleNotes) {
      const key =
        order === "chapter" ? note.chapter : dayGroupLabel(note.createdAt);
      const label =
        order === "chapter"
          ? `Chapter ${chapterOf(note.chapter).numeral} · ${chapterOf(note.chapter).title}`
          : key;
      const prev = groups[groups.length - 1];
      if (prev && prev.key === key) {
        prev.items.push(note);
      } else {
        groups.push({ key, label, items: [note] });
      }
    }
    return groups;
  }, [visibleNotes, order]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? "smooth" : "instant",
    });
    setScrolledAway(false);
  }, []);

  // Open cleanly anchored at the newest entry at the bottom in Stream mode.
  useLayoutEffect(() => {
    if (!mounted) return;
    if (order === "time") {
      scrollToBottom(false);
    } else {
      scroller.current?.scrollTo({ top: 0, behavior: "instant" });
      setScrolledAway(false);
    }
  }, [mounted, order, scrollToBottom]);

  // Track the exact composer dock height (single-line, multi-line, reply banner).
  // Because paddingBottom stays constant while the keyboard moves via GPU y,
  // composerHeight only changes when the draft wraps or a reply banner toggles.
  useLayoutEffect(() => {
    const node = composerDockRef.current;
    if (!mounted || !node) return;
    const update = () => {
      const next = Math.ceil(node.getBoundingClientRect().height);
      if (next > 0) setComposerHeight(next);
      const padBottom = parseFloat(getComputedStyle(node).paddingBottom);
      if (Number.isFinite(padBottom) && padBottom > 0) {
        setSafeBottomPx(Math.round(padBottom));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [mounted, replyTo]);

  // Keep bottom pinned when a new note lands or composer grows multi-line/reply.
  // Keyboard open/close itself needs no scrollTo — GPU streamY tracks it 1:1.
  useEffect(() => {
    if (!mounted || order !== "time") return;
    if (justSentId || replyTo || composerHeight > 74) {
      const frame = requestAnimationFrame(() => scrollToBottom(true));
      return () => cancelAnimationFrame(frame);
    }
  }, [
    mounted,
    order,
    justSentId,
    replyTo,
    composerHeight,
    visibleNotes.length,
    scrollToBottom,
  ]);

  // Auto-size textarea cleanly from 40px (1 line) up to 4 lines.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "40px";
    const next = Math.min(Math.max(el.scrollHeight, 40), 100);
    el.style.height = `${next}px`;
  }, [draft]);

  const handleScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setScrolledAway(distanceFromBottom > 120);
  }, []);

  const handleSend = useCallback(() => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const target = replyTo;
    const createdId = add({
      chapter: target ? target.chapter : CURRENT_CHAPTER,
      page: target ? target.page : CURRENT_PAGE,
      color: (target ? target.color : "invisible") as LabColor,
      quote: target ? target.quote : null,
      text: trimmed,
      range: target ? target.range : null,
    });
    setDraft("");
    setReplyTo(null);
    setJustSentId(createdId);
    if (order !== "time") setOrder("time");
    if (kind === "highlights") setKind("all");
    if (inkFilter && target && target.color !== inkFilter) setInkFilter(null);
    if (inkFilter && !target) setInkFilter(null);
    requestAnimationFrame(() => scrollToBottom(true));
  }, [draft, replyTo, add, order, kind, inkFilter, scrollToBottom]);

  const handleStartReply = useCallback(
    (note: LabNote) => {
      setMenuOpen(false);
      setReplyTo(note);
      // Focus synchronously inside the user gesture so iOS Safari opens the
      // software keyboard reliably (deferring to rAF is blocked by WebKit).
      inputRef.current?.focus();
      openKeyboard();
    },
    [openKeyboard],
  );

  const handleJump = useCallback(
    (note: LabNote) => {
      setJumpedNote({ id: note.id, page: note.page, key: Date.now() });
      popClose();
    },
    [popClose],
  );

  // Interactive left-edge swipe-back gesture (iOS UINavigationController)
  const onEdgePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!open) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setMenuOpen(false);
      dragState.current = {
        active: true,
        pointerId: event.pointerId,
        startX: event.clientX,
        lastX: event.clientX,
        lastTime: performance.now(),
        velocity: 0,
      };
    },
    [open],
  );

  const onEdgePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = dragState.current;
      if (!state?.active || state.pointerId !== event.pointerId) return;
      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      const dx = event.clientX - state.startX;
      state.velocity = ((event.clientX - state.lastX) / dt) * 1000;
      state.lastX = event.clientX;
      state.lastTime = now;
      const next = Math.max(0, Math.min(1, 1 - dx / width));
      progress.set(next);
    },
    [progress, width],
  );

  const finishEdgeDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = dragState.current;
      if (!state?.active || state.pointerId !== event.pointerId) return;
      dragState.current = null;
      const current = progress.get();
      const shouldPop = current < 0.62 || state.velocity > 520;
      if (shouldPop) {
        popClose();
      } else {
        animateProgress(1);
      }
    },
    [progress, popClose, animateProgress],
  );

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
    if (kind !== "all")
      return `${kind === "notes" ? "Notes" : "Highlights"} · ${countLabel}`;
    return countLabel;
  }, [visibleNotes.length, order, kind]);

  const hasDraft = draft.trim().length > 0;

  // Interactive downward drag on the composer dock (Telegram / UIKit
  // UIScrollViewKeyboardDismissModeInteractive): scrubs keyboard, composer,
  // edge fade, and messages down together 1:1 under the finger.
  const onComposerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!typing) return;
      kbDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastY: event.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        scrubbing: false,
        startKbY: kbY.get(),
      };
    },
    [typing, kbY],
  );

  const onComposerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = kbDragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      state.velocityY = ((event.clientY - state.lastY) / dt) * 1000;
      state.lastY = event.clientY;
      state.lastTime = now;

      if (!state.scrubbing) {
        if (dy > 10 && dy > Math.abs(dx) * 1.2) {
          state.scrubbing = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          if (bare) {
            // Real mobile browser: trigger predictive UIKit close right away.
            kbDragRef.current = null;
            closeKeyboard();
            return;
          }
          stopKeyboardAnim();
          handleKeyboardStart(0);
        } else {
          return;
        }
      }

      const nextKb = Math.max(
        0,
        Math.min(KEYBOARD_HEIGHT, state.startKbY - (dy - 10)),
      );
      kbY.set(nextKb);
    },
    [bare, kbY, stopKeyboardAnim, handleKeyboardStart, closeKeyboard],
  );

  const finishComposerDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = kbDragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      kbDragRef.current = null;
      if (!state.scrubbing) return;
      const current = kbY.get();
      const shouldClose =
        current < KEYBOARD_HEIGHT * 0.72 || state.velocityY > 420;
      if (shouldClose) {
        closeKeyboard(-state.velocityY);
      } else {
        animateKeyboardTo(KEYBOARD_HEIGHT, -state.velocityY);
      }
    },
    [kbY, closeKeyboard, animateKeyboardTo],
  );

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

      {/* ── Pushed layer: Telegram-inspired Literary Notebook Stream ── */}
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
              "relative flex size-full flex-col overflow-hidden bg-[var(--stream-canvas)] [--stream-canvas:color-mix(in_srgb,var(--background)_93.5%,var(--foreground)_6.5%)] dark:[--stream-canvas:var(--background)]",
              !bare && "rounded-[54px]",
            )}
          >
            {/* Interactive left-edge swipe-back gesture strip (inset clear of header Back button and composer) */}
            <div
              data-edge-swipe
              onPointerDown={onEdgePointerDown}
              onPointerMove={onEdgePointerMove}
              onPointerUp={finishEdgeDrag}
              onPointerCancel={finishEdgeDrag}
              style={{
                top: "calc(var(--safe-top) + 56px)",
                bottom: `${composerHeight + 16}px`,
              }}
              className="absolute left-0 z-40 w-6 touch-pan-y"
            />

            {/* ── Scrollable Stream (stationary outer scroller; GPU streamY on inner track) ── */}
            <div
              ref={scroller}
              data-stream-scroll
              onScroll={handleScroll}
              onClick={() => {
                if (menuOpen) setMenuOpen(false);
                if (typing) closeKeyboard();
              }}
              className="flex-1 overflow-y-auto px-3.5"
              style={{
                paddingTop:
                  "calc(var(--safe-top) + 64px + var(--kb-top-comp, 0px))",
                paddingBottom: `${composerHeight + 18}px`,
              }}
            >
              <motion.div
                style={{ y: streamY }}
                className="mx-auto flex min-h-full max-w-[460px] flex-col justify-end gap-4 will-change-transform"
              >
                {sections.length === 0 ? (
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
                ) : (
                  sections.map((section) => (
                    <div key={section.key} className="flex flex-col gap-2">
                      {/* Telegram ChatMessageDateHeader-style frosted pill */}
                      <div className="pointer-events-none flex justify-center py-1">
                        <span className="rounded-full bg-background/80 px-3 py-[3px] text-[11px] font-medium tracking-[0.01em] text-muted-foreground backdrop-blur-md shadow-[0_0_0_0.5px_rgba(16,15,15,0.05),0_1px_4px_rgba(16,15,15,0.03)] dark:bg-card/85 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.08),0_1px_6px_rgba(0,0,0,0.22)]">
                          {section.label}
                        </span>
                      </div>

                      <div className="flex flex-col gap-2">
                        {section.items.map((note) => (
                          <StreamEntry
                            key={note.id}
                            note={note}
                            isNew={note.id === justSentId}
                            onJump={handleJump}
                            onReply={handleStartReply}
                          />
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </motion.div>
            </div>

            {/* ── Top Progressive EdgeEffect + Floating Glass Navigation Controls ── */}
            <div
              className="pointer-events-none absolute inset-x-0 z-30"
              style={{
                top: "var(--vv-offset-top, 0px)",
                height: "calc(var(--safe-top) + 88px)",
                background:
                  "linear-gradient(to bottom, var(--stream-canvas) 0%, color-mix(in srgb, var(--stream-canvas) 92%, transparent) 60%, transparent 100%)",
              }}
            />
            <header
              className="pointer-events-none absolute inset-x-0 z-30 flex items-center justify-between px-3 pb-2"
              style={{
                top: "var(--vv-offset-top, 0px)",
                paddingTop: "calc(var(--safe-top) + 8px)",
              }}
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

              {/* Center: Floating glass title capsule (taps to toggle Stream / Chapter or open view menu) */}
              <button
                type="button"
                data-toggle-menu-title
                onClick={(event) => {
                  event.stopPropagation();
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

            {/* Floating Liquid-Glass View & Filter Popover (replaces cramped header bars) */}
            <AnimatePresence>
              {menuOpen && (
                <motion.div
                  key="view-menu"
                  data-filter-popover
                  initial={{ opacity: 0, y: -8, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.95 }}
                  transition={{ duration: 0.2, ease: EASE }}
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
                height: `${composerHeight + 12}px`,
                background:
                  "linear-gradient(to top, var(--stream-canvas) 0%, color-mix(in srgb, var(--stream-canvas) 92%, transparent) 58%, transparent 100%)",
              }}
            />

            {/* ── Floating 40×40 Glass Scroll-to-Bottom Button (ChatHistoryNavigationButtonNode) ── */}
            <AnimatePresence>
              {scrolledAway && order === "time" && (
                <motion.button
                  type="button"
                  data-scroll-bottom
                  aria-label="Scroll to newest"
                  initial={{ opacity: 0, scale: 0.82 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.82 }}
                  transition={SPRING_SNAP}
                  onClick={() => scrollToBottom(true)}
                  style={{
                    bottom: `${composerHeight + 10}px`,
                    y: dockY,
                  }}
                  className={cn(
                    "absolute right-3 z-30 inline-flex size-10 items-center justify-center rounded-full text-foreground transition-transform active:scale-92 will-change-transform",
                    GLASS_SURFACE,
                  )}
                >
                  <ArrowDown className="size-[18px] stroke-[2]" />
                </motion.button>
              )}
            </AnimatePresence>

            {/* ── Telegram-Grade Floating Glass Composer (locked 1:1 to keyboard kbY) ── */}
            <motion.div
              ref={composerDockRef}
              className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-3 pt-1 will-change-transform"
              style={{
                y: dockY,
                paddingBottom: "max(var(--safe-bottom), 14px)",
              }}
            >
              <div
                data-composer-pill
                onPointerDown={onComposerPointerDown}
                onPointerMove={onComposerPointerMove}
                onPointerUp={finishComposerDrag}
                onPointerCancel={finishComposerDrag}
                className={cn(
                  "pointer-events-auto mx-auto max-w-[460px] overflow-hidden rounded-[20px] transition-shadow",
                  GLASS_SURFACE,
                )}
              >
                {/* Inline Reply-to-Highlight accessory inside the unified glass capsule */}
                <AnimatePresence initial={false}>
                  {replyTo && (
                    <motion.div
                      key={replyTo.id}
                      data-reply-banner
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: EASE }}
                      className="overflow-hidden"
                    >
                      <div className="px-2 pt-2">
                        <div
                          style={
                            {
                              "--reply-ink":
                                replyTo.color === "invisible"
                                  ? "var(--muted-foreground)"
                                  : colorVar(replyTo.color),
                            } as CSSProperties
                          }
                          className="flex items-center gap-2 rounded-[13px] bg-[color-mix(in_srgb,var(--reply-ink)_11%,transparent)] py-1.5 pl-2.5 pr-1.5"
                        >
                          <span
                            aria-hidden
                            className="h-7 w-[2.5px] shrink-0 rounded-full bg-[var(--reply-ink)]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[10.5px] font-medium leading-[1.2] text-muted-foreground">
                              Replying to p. {replyTo.page}
                            </div>
                            <p className="truncate font-serif text-[12.5px] italic leading-[1.35] text-foreground/85">
                              {replyTo.quote ?? replyTo.text}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label="Cancel reply"
                            onPointerDown={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => setReplyTo(null)}
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Single-line 40px capsule row: block textarea (py-10px + leading-20px = 40px exact) */}
                <div className="relative flex min-h-[40px] items-end">
                  <textarea
                    ref={inputRef}
                    data-stream-input
                    rows={1}
                    value={draft}
                    placeholder={
                      replyTo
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
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        handleSend();
                      }
                    }}
                    className={cn(
                      "block h-[40px] min-h-[40px] max-h-[100px] w-full resize-none bg-transparent py-[10px] pl-4 text-[16px] leading-[20px] text-foreground placeholder:text-muted-foreground/65 focus:outline-none",
                      hasDraft ? "pr-[44px]" : "pr-4",
                    )}
                  />

                  {/* Concentric 34×34 send circle (3px inset inside 40px pill → r=17 inside r=20) */}
                  <AnimatePresence>
                    {hasDraft && (
                      <motion.button
                        key="send"
                        type="button"
                        data-stream-send
                        aria-label="Send note"
                        initial={{ scale: 0.45, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.45, opacity: 0 }}
                        transition={SPRING_SNAP}
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={handleSend}
                        className="absolute bottom-[3px] right-[3px] inline-flex size-[34px] items-center justify-center rounded-full bg-foreground text-background transition-transform active:scale-90"
                      >
                        <ArrowUp className="size-[17px] stroke-[2.5]" />
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>

            {/* Simulated iOS keyboard locked 1:1 to the same kbY MotionValue */}
            <FauxKeyboard open={typing} kbY={kbY} />
          </section>
        </motion.div>
      )}
    </div>
  );
}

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
 * - Highlights & Quoted Notes sit cleanly on crisp elevated paper (`bg-background`
 *   in light, `bg-card` in dark) with Telegram-style ink-washed nested quote boxes
 *   and zero harsh borders.
 * - Standalone Reader Thoughts are gently offset to the right (`ml-7`) on a soft
 *   warm-tinted surface with an organic bottom-right corner (`rounded-br-[6px]`),
 *   creating a calm dialogue between the book and the reader.
 */
function StreamEntry({
  note,
  isNew,
  onJump,
  onReply,
}: {
  note: LabNote;
  isNew: boolean;
  onJump: (note: LabNote) => void;
  onReply: (note: LabNote) => void;
}) {
  const isStandaloneThought = !note.quote;
  const ink =
    note.color === "invisible"
      ? "var(--muted-foreground)"
      : colorVar(note.color);
  const time = compactTime(note.createdAt);

  if (isStandaloneThought) {
    return (
      <motion.article
        layout="position"
        data-stream-entry={note.id}
        initial={isNew ? { opacity: 0, y: 12, scale: 0.96 } : false}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING_CALM}
        className="ml-8 self-end rounded-[18px] rounded-br-[6px] bg-[color-mix(in_srgb,var(--background)_88%,var(--highlighter-band)_12%)] px-3.5 py-2.5 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.65),0_1px_2px_rgba(16,15,15,0.028)] dark:bg-[color-mix(in_srgb,var(--card)_86%,var(--highlighter-band)_14%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.06)]"
      >
        <p className="text-[14.5px] leading-[1.48] text-foreground">
          {note.text}
          <span className="float-right ml-3 mt-[4px] select-none text-[10.5px] tabular-nums text-muted-foreground/75">
            p. {note.page} · {time}
          </span>
        </p>
      </motion.article>
    );
  }

  return (
    <motion.article
      layout="position"
      data-stream-entry={note.id}
      initial={isNew ? { opacity: 0, y: 12, scale: 0.96 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={SPRING_CALM}
      style={{ ["--entry-ink" as string]: ink } as CSSProperties}
      className="mr-4 rounded-[18px] bg-background p-2 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.85),0_1px_2.5px_rgba(16,15,15,0.03)] dark:bg-[color-mix(in_srgb,var(--card)_94%,white_6%)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.08)]"
    >
      {/* Tappable ink-washed passage box (concentric 10px radius inside 18px card with 8px padding) */}
      <button
        type="button"
        data-entry-jump={note.id}
        onClick={(event) => {
          event.stopPropagation();
          onJump(note);
        }}
        className="group relative block w-full overflow-hidden rounded-[10px] bg-[color-mix(in_srgb,var(--entry-ink)_10%,transparent)] py-2 pl-3.5 pr-3 text-left transition-colors active:bg-[color-mix(in_srgb,var(--entry-ink)_16%,transparent)]"
      >
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-[3px] bg-[var(--entry-ink)]"
        />
        <p className="font-serif text-[14.5px] italic leading-[1.5] text-foreground/92">
          {note.quote}
        </p>
      </button>

      {note.text ? (
        <div className="px-2 pb-0.5 pt-2">
          <p className="text-[14.5px] leading-[1.48] text-foreground">
            {note.text}
          </p>
          <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground/75">
            <span>
              Ch. {chapterOf(note.chapter).numeral} · p. {note.page} · {time}
            </span>
            <button
              type="button"
              data-entry-reply={note.id}
              aria-label="Reply to highlight"
              onClick={(event) => {
                event.stopPropagation();
                onReply(note);
              }}
              className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <CornerUpLeft className="size-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between px-2 pb-0.5 pt-1.5 text-[11px] tabular-nums text-muted-foreground/75">
          <span>
            Ch. {chapterOf(note.chapter).numeral} · p. {note.page} · {time}
          </span>
          <button
            type="button"
            data-entry-reply={note.id}
            aria-label="Reply to highlight"
            onClick={(event) => {
              event.stopPropagation();
              onReply(note);
            }}
            className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <CornerUpLeft className="size-3.5" />
          </button>
        </div>
      )}
    </motion.article>
  );
}
