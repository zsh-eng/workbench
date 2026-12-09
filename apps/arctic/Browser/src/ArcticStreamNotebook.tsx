import {
  computeKeyboardDockLift,
  useInteractiveKeyboardDismiss,
  useKeyboardPinnedScroll,
  useSmoothKeyboard,
} from "@workbench/elements/keyboard";
import { useLiftMenu, type LiftMenuItem } from "@workbench/elements/lift-menu";
import {
  animateSpring,
  SPRINGS,
  type SpringAnimationHandle,
} from "@workbench/elements/spring";
import {
  animateMessageSend,
  animateStreamInsert,
  useStickyHeader,
  useSwipeAction,
  useSwipeBack,
  type MessageSendOrigin,
} from "@workbench/elements/stream-motion";
import { InkSwatches, type InkSwatch } from "@zsh-eng/text-highlighter/react";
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
} from "react";
import { createPortal } from "react-dom";
import {
  COLOURS,
  editAnnotation,
  newAnnotation,
  saveAnnotation,
  type Annotation,
  type Colour,
} from "./annotations";
import type { Article } from "./articles";
import { reportError, showToast, useSession } from "./state";
import "@workbench/elements/lift-menu.css";
import "./stream-notebook.css";

type StreamOrder = "time" | "reading";
type KindFilter = "all" | "notes" | "quotes";

type StreamRow =
  | { kind: "header"; key: string; sectionKey: string; label: string }
  | {
      kind: "entry";
      key: string;
      sectionKey: string;
      sectionLabel: string;
      item: Annotation;
    };

const MAX_TEXTAREA_HEIGHT = 120;
const FALLBACK_KEYBOARD_HEIGHT = 302;

const ARCTIC_SWATCHES: readonly InkSwatch<Colour>[] = COLOURS.map((colour) => ({
  id: colour,
  color: `var(--hl-swatch-${colour})`,
}));

const INK_SOLID: Record<Colour, string> = {
  yellow: "#e9b520",
  sage: "#4bab6f",
  rose: "#e5688c",
  blue: "#38a4d1",
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function daySectionKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayGroupLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
  const diffDays = Math.round((startToday - startDate) / 86_400_000);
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

export interface ArcticStreamNotebookProps {
  open: boolean;
  onClose: () => void;
  article: Article;
  annotations: Annotation[];
  onReveal: (id: string) => void;
}

/**
 * Full-screen pushed Telegram-inspired Notebook stream for Arctic Web,
 * powered directly by `@workbench/elements` headless primitives.
 */
export function ArcticStreamNotebook({
  open,
  onClose,
  article,
  annotations,
  onReveal,
}: ArcticStreamNotebookProps) {
  const session = useSession();
  const reduced = prefersReducedMotion();
  const [mounted, setMounted] = useState(open);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 390,
  );
  const [order, setOrder] = useState<StreamOrder>("time");
  const [kind, setKind] = useState<KindFilter>("all");
  const [inkFilter, setInkFilter] = useState<Colour | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    item: Annotation;
    x: number;
    y: number;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const stashedComposeRef = useRef<string | null>(null);
  const [replyTo, setReplyTo] = useState<Annotation | null>(null);
  const [editingItem, setEditingItem] = useState<Annotation | null>(null);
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
  const [composerHeight, setComposerHeight] = useState(72);
  const [safeBottomPx, setSafeBottomPx] = useState(14);
  const [notebookEl, setNotebookEl] = useState<HTMLElement | null>(null);
  const notebookElRef = useRef<HTMLElement | null>(null);
  notebookElRef.current = notebookEl;

  const layerRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const edgeShadowRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const composerPillRef = useRef<HTMLDivElement>(null);
  const bottomEdgeRef = useRef<HTMLDivElement>(null);
  const floatingHeaderWrapRef = useRef<HTMLDivElement>(null);
  const floatingHeaderTextRef = useRef<HTMLSpanElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const progressRef = useRef(open ? 1 : 0);
  const pushAnimRef = useRef<SpringAnimationHandle | null>(null);
  const prevComposerHeightRef = useRef(72);
  const lastMeasuredComposerRef = useRef(72);
  const preResizeScrollTopRef = useRef<number | null>(null);
  const headerScrollRafRef = useRef(0);
  const restoreClearTimerRef = useRef(0);
  const justSentTimerRef = useRef(0);
  const sendPinUntilRef = useRef(0);
  const sendOriginRef = useRef<MessageSendOrigin | null>(null);
  const sendWasAtBottomRef = useRef(false);
  const animatedSentIdRef = useRef<string | null>(null);
  const hideFloatingHeaderRef = useRef<() => void>(() => {});
  const kbYRef = useRef(0);
  const scrolledAwayRef = useRef(false);
  const setScrollBtnVisRef = useRef<((shown: boolean) => void) | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const width = viewportWidth || 390;

  // Apply horizontal push progress (0 = off-screen right, 1 = full-screen) directly on DOM refs.
  const applyProgress = useCallback(
    (value: number) => {
      const clamped = Math.max(0, Math.min(1, value));
      progressRef.current = clamped;
      const layer = layerRef.current;
      if (layer) {
        const x = (1 - clamped) * width;
        layer.style.transform =
          Math.abs(x) < 0.1 ? "" : `translate3d(${x}px, 0, 0)`;
      }
      const scrim = scrimRef.current;
      if (scrim) {
        scrim.style.opacity = String(clamped * 0.14);
      }
      const shadow = edgeShadowRef.current;
      if (shadow) {
        const edgeOpacity =
          clamped < 0.08
            ? clamped / 0.08
            : clamped > 0.94
              ? (1 - clamped) / 0.06
              : 1;
        shadow.style.opacity = String(Math.max(0, Math.min(1, edgeOpacity)));
      }
    },
    [width],
  );

  const animateProgress = useCallback(
    (target: number, onComplete?: () => void) => {
      pushAnimRef.current?.stop();
      pushAnimRef.current = null;
      if (reduced || Math.abs(progressRef.current - target) < 0.005) {
        applyProgress(target);
        onComplete?.();
        return;
      }
      pushAnimRef.current = animateSpring(
        progressRef.current,
        target,
        SPRINGS.sheet,
        {
          threshold: 0.002,
          onUpdate: (val) => applyProgress(val),
          onComplete: () => {
            pushAnimRef.current = null;
            applyProgress(target);
            onComplete?.();
          },
        },
      );
    },
    [reduced, applyProgress],
  );

  const computeDockLift = useCallback(
    (keyboardHeight: number) =>
      computeKeyboardDockLift(
        keyboardHeight,
        FALLBACK_KEYBOARD_HEIGHT,
        safeBottomPx,
      ),
    [safeBottomPx],
  );

  const applyDockLiftDom = useCallback(
    (keyboardHeight: number) => {
      const lift = computeDockLift(keyboardHeight);
      const transform = lift > 0.05 ? `translate3d(0, ${-lift}px, 0)` : "";
      if (composerDockRef.current) {
        composerDockRef.current.style.transform = transform;
      }
      if (bottomEdgeRef.current) {
        bottomEdgeRef.current.style.transform = transform;
      }
      if (notebookElRef.current) {
        notebookElRef.current.style.setProperty(
          "--asn-dock-y",
          lift > 0.05 ? `${-lift}px` : "0px",
        );
      }
    },
    [computeDockLift],
  );

  const pinnedScroll = useKeyboardPinnedScroll({
    scrollerRef,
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
    },
  });

  const keyboard = useSmoothKeyboard({
    container: notebookEl,
    simulated: false,
    reducedMotion: reduced,
    resetWindowScroll: false,
    storageKeyPrefix: "arctic-kb-height",
    onTransitionStart: pinnedScroll.handleKeyboardStart,
    onTransitionEnd: pinnedScroll.handleKeyboardEnd,
  });

  useEffect(() => {
    return keyboard.subscribe((value) => {
      kbYRef.current = value;
      pinnedScroll.syncTrackTransform(value);
      applyDockLiftDom(value);
    });
  }, [keyboard, pinnedScroll, applyDockLiftDom]);

  const openKeyboard = useCallback(() => {
    setMenuOpen(false);
    setContextMenu(null);
    setTyping(true);
  }, []);

  const closeKeyboard = useCallback(() => {
    setTyping(false);
    inputRef.current?.blur();
  }, []);

  if (open && !mounted) {
    setMounted(true);
  }

  const prevOpenRef = useRef(open);
  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open) {
      if (!wasOpen) {
        previouslyFocusedRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        applyProgress(0);
      }
      animateProgress(1);
      return;
    }
    if (wasOpen) {
      closeKeyboard();
      setMenuOpen(false);
      setContextMenu(null);
      animateProgress(0, () => {
        pinnedScroll.reset();
        scrolledAwayRef.current = false;
        kbYRef.current = 0;
        keyboard.setHeight(0);
        applyDockLiftDom(0);
        setMounted(false);
        const prevFocused = previouslyFocusedRef.current;
        previouslyFocusedRef.current = null;
        if (prevFocused?.isConnected) {
          prevFocused.focus({ preventScroll: true });
        }
      });
    }
  }, [
    open,
    applyProgress,
    animateProgress,
    closeKeyboard,
    pinnedScroll,
    keyboard,
    applyDockLiftDom,
  ]);

  useEffect(
    () => () => {
      pushAnimRef.current?.stop();
      window.clearTimeout(restoreClearTimerRef.current);
      window.clearTimeout(justSentTimerRef.current);
      cancelAnimationFrame(headerScrollRafRef.current);
    },
    [],
  );

  // Filtered and ordered entries
  const visibleItems = useMemo(() => {
    const filtered = annotations.filter((item) => {
      if (kind === "notes" && !item.note.trim()) return false;
      if (kind === "quotes" && !item.quote) return false;
      if (inkFilter && (item.colour ?? "yellow") !== inkFilter) return false;
      if (inkFilter && !item.quote) return false;
      return true;
    });
    if (order === "reading") {
      return [...filtered].sort((a, b) => {
        const aStart = a.quote?.start ?? Number.MAX_SAFE_INTEGER;
        const bStart = b.quote?.start ?? Number.MAX_SAFE_INTEGER;
        if (aStart !== bStart) return aStart - bStart;
        return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
      });
    }
    return [...filtered].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
  }, [annotations, kind, inkFilter, order]);

  const rows = useMemo<StreamRow[]>(() => {
    const out: StreamRow[] = [];
    let currentSection = "";
    for (const item of visibleItems) {
      const sectionKey =
        order === "reading"
          ? item.quote
            ? "passages"
            : "article-notes"
          : daySectionKey(item.createdAt);
      const label =
        order === "reading"
          ? item.quote
            ? "In article"
            : "Article thoughts"
          : dayGroupLabel(item.createdAt);
      if (sectionKey !== currentSection) {
        currentSection = sectionKey;
        out.push({
          kind: "header",
          key: `hdr:${order}:${sectionKey}:${out.length}`,
          sectionKey,
          label,
        });
      }
      out.push({
        kind: "entry",
        key: item.id,
        sectionKey,
        sectionLabel: label,
        item,
      });
    }
    return out;
  }, [visibleItems, order]);

  const stickyHeader = useStickyHeader({
    scrollerRef,
    listContainerRef,
    wrapRef: floatingHeaderWrapRef,
    textRef: floatingHeaderTextRef,
    active: mounted,
    virtualized: false,
    getTopComp: pinnedScroll.getTopComp,
    deps: [rows, viewportWidth],
  });
  hideFloatingHeaderRef.current = stickyHeader.hide;

  const setScrolledAway = useCallback((shown: boolean) => {
    if (shown === scrolledAwayRef.current) return;
    scrolledAwayRef.current = shown;
    setScrollBtnVisRef.current?.(shown);
  }, []);

  const scrollToBottom = useCallback(
    (smooth = false) => {
      const el = scrollerRef.current;
      if (!el) return;
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth ? "smooth" : "instant",
      });
      setScrolledAway(false);
    },
    [setScrolledAway],
  );

  // Anchor at newest entry in Stream mode, or top in Reading order.
  useLayoutEffect(() => {
    if (!mounted) return;
    stickyHeader.resetInstant();
    if (order === "time") {
      scrollToBottom(false);
    } else {
      scrollerRef.current?.scrollTo({ top: 0, behavior: "instant" });
      setScrolledAway(false);
    }
  }, [mounted, order, scrollToBottom, setScrolledAway, stickyHeader]);

  const hasBanner = Boolean(editingItem || replyTo);
  const effectiveComposerHeight = composerHeight + (hasBanner ? 60 : 0);

  useLayoutEffect(() => {
    const node = composerDockRef.current;
    if (!mounted || !node) return;
    const measure = () => {
      const next = Math.ceil(node.offsetHeight);
      if (next > 0 && next !== lastMeasuredComposerRef.current) {
        if (preResizeScrollTopRef.current === null && scrollerRef.current) {
          preResizeScrollTopRef.current = scrollerRef.current.scrollTop;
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

  useLayoutEffect(() => {
    const prev = prevComposerHeightRef.current;
    prevComposerHeightRef.current = effectiveComposerHeight;
    const baseScrollTop = preResizeScrollTopRef.current;
    preResizeScrollTopRef.current = null;
    const delta = effectiveComposerHeight - prev;
    const el = scrollerRef.current;
    if (!mounted || !el || delta === 0 || order !== "time") return;
    if (performance.now() < sendPinUntilRef.current) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    const origin = baseScrollTop ?? el.scrollTop;
    el.scrollTop = Math.max(0, origin + delta);
  }, [mounted, effectiveComposerHeight, order]);

  // Telegram outgoing message send flight
  useLayoutEffect(() => {
    if (!mounted || order !== "time" || !justSentId) return;
    if (animatedSentIdRef.current === justSentId) return;
    const el = scrollerRef.current;
    if (!el) return;
    const cardEl = el.querySelector<HTMLElement>(
      `[data-stream-entry="${CSS.escape(justSentId)}"]`,
    );
    if (!cardEl) return;

    animatedSentIdRef.current = justSentId;
    const origin = sendOriginRef.current;
    sendOriginRef.current = null;
    const wasAtBottom = sendWasAtBottomRef.current;
    sendWasAtBottomRef.current = false;

    if (wasAtBottom) {
      el.scrollTop = el.scrollHeight;
      const rowEl = cardEl.closest<HTMLElement>("[data-entry-row]");
      const insertedH = rowEl ? rowEl.offsetHeight : cardEl.offsetHeight + 8;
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
      const node = scrollerRef.current?.querySelector<HTMLElement>(
        `[data-stream-entry="${CSS.escape(justSentId)}"]`,
      );
      if (node) {
        animateMessageSend(node, origin, { reducedMotion: reduced });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [mounted, order, justSentId, rows, reduced, scrollToBottom]);

  // Multiline textarea auto-size (20px..120px)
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
      const el = scrollerRef.current;
      if (!el) return;
      setScrolledAway(el.scrollHeight - el.scrollTop - el.clientHeight > 120);
      stickyHeader.sync(true);
    });
  }, [stickyHeader, setScrolledAway]);

  const capturePreResizeScroll = useCallback(() => {
    if (preResizeScrollTopRef.current === null && scrollerRef.current) {
      preResizeScrollTopRef.current = scrollerRef.current.scrollTop;
    }
  }, []);

  const cancelReply = useCallback(() => {
    capturePreResizeScroll();
    setReplyTo(null);
  }, [capturePreResizeScroll]);

  const cancelEditing = useCallback(() => {
    capturePreResizeScroll();
    setEditingItem(null);
    if (stashedComposeRef.current !== null) {
      setDraft(stashedComposeRef.current);
      stashedComposeRef.current = null;
    } else {
      setDraft("");
    }
  }, [capturePreResizeScroll]);

  // Document Escape precedence: context menu -> filter popover -> Edit -> Reply -> Close Notebook
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      if (contextMenu) {
        setContextMenu(null);
        return;
      }
      if (menuOpen) {
        setMenuOpen(false);
        return;
      }
      if (editingItem) {
        cancelEditing();
        return;
      }
      if (replyTo) {
        cancelReply();
        return;
      }
      onClose();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [
    open,
    contextMenu,
    menuOpen,
    editingItem,
    replyTo,
    cancelEditing,
    cancelReply,
    onClose,
  ]);

  const handleSend = useCallback(async () => {
    const rawDraft = draftRef.current;
    const trimmed = rawDraft.trim();

    if (editingItem) {
      if (!trimmed && !editingItem.quote) return;
      capturePreResizeScroll();
      const el = scrollerRef.current;
      const wasNearBottom =
        Boolean(el) &&
        order === "time" &&
        el!.scrollHeight - el!.scrollTop - el!.clientHeight < 48;
      const targetItem = editingItem;
      const prevStashed = stashedComposeRef.current;
      setEditingItem(null);
      if (prevStashed !== null) {
        setDraft(prevStashed);
        stashedComposeRef.current = null;
      } else {
        setDraft("");
      }
      try {
        await editAnnotation(session, targetItem, { note: trimmed });
      } catch (error) {
        reportError(error);
        stashedComposeRef.current = prevStashed;
        setEditingItem(targetItem);
        setDraft((cur) => (cur && cur !== prevStashed ? cur : rawDraft));
        return;
      }
      setEditedIds((prev) => new Set(prev).add(targetItem.id));
      setRestoredIds(new Set([targetItem.id]));
      window.clearTimeout(restoreClearTimerRef.current);
      restoreClearTimerRef.current = window.setTimeout(() => {
        setRestoredIds(new Set());
      }, 850);
      if (wasNearBottom) {
        requestAnimationFrame(() => {
          const node = scrollerRef.current;
          if (node) node.scrollTop = node.scrollHeight;
        });
      }
      return;
    }

    if (!trimmed) return;
    const target = replyTo;
    const pillRect = composerPillRef.current?.getBoundingClientRect();
    const origin: MessageSendOrigin | null = pillRect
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
    const el = scrollerRef.current;
    const wasAtBottom =
      Boolean(el) &&
      order === "time" &&
      el!.scrollHeight - el!.scrollTop - el!.clientHeight < 80;

    setDraft("");
    setReplyTo(null);

    let affectedId: string;
    if (target?.quote && !target.note.trim()) {
      // Bare highlight upgraded with a note in place.
      affectedId = target.id;
      try {
        await editAnnotation(session, target, { note: trimmed });
      } catch (error) {
        reportError(error);
        setReplyTo(target);
        setDraft((cur) => cur || rawDraft);
        return;
      }
      setRestoredIds(new Set([affectedId]));
      window.clearTimeout(restoreClearTimerRef.current);
      restoreClearTimerRef.current = window.setTimeout(() => {
        setRestoredIds(new Set());
      }, 850);
      return;
    }

    const created = target?.quote
      ? newAnnotation(article.url, {
          quote: target.quote,
          colour: target.colour ?? "yellow",
          isHighlighted: false,
          note: trimmed,
        })
      : newAnnotation(article.url, {
          note: trimmed,
          isHighlighted: false,
          colour: undefined,
        });
    affectedId = created.id;
    sendOriginRef.current = origin;
    sendWasAtBottomRef.current = wasAtBottom;
    sendPinUntilRef.current = performance.now() + 800;
    animatedSentIdRef.current = null;
    setJustSentId(affectedId);

    try {
      await saveAnnotation(session, created);
    } catch (error) {
      reportError(error);
      setJustSentId(null);
      sendOriginRef.current = null;
      setReplyTo(target);
      setDraft((cur) => cur || rawDraft);
      return;
    }

    window.clearTimeout(justSentTimerRef.current);
    justSentTimerRef.current = window.setTimeout(() => {
      setJustSentId(null);
    }, 640);

    if (order !== "time") setOrder("time");
    if (kind === "quotes" && !created.quote) setKind("all");
    if (inkFilter && (!created.quote || created.colour !== inkFilter)) {
      setInkFilter(null);
    }
  }, [
    editingItem,
    capturePreResizeScroll,
    order,
    session,
    replyTo,
    article.url,
    kind,
    inkFilter,
  ]);

  const handleStartEdit = useCallback(
    (item: Annotation) => {
      setMenuOpen(false);
      setContextMenu(null);
      setReplyTo(null);
      if (!editingItem) {
        stashedComposeRef.current = draftRef.current;
      }
      capturePreResizeScroll();
      setEditingItem(item);
      setDraft(item.note);
      const input = inputRef.current;
      if (input) {
        input.focus({ preventScroll: true });
        const end = item.note.length;
        requestAnimationFrame(() => input.setSelectionRange(end, end));
      }
      openKeyboard();
    },
    [editingItem, capturePreResizeScroll, openKeyboard],
  );

  const handleStartReply = useCallback(
    (item: Annotation) => {
      setMenuOpen(false);
      setContextMenu(null);
      inputRef.current?.focus({ preventScroll: true });
      openKeyboard();
      if (editingItem) {
        setEditingItem(null);
        if (stashedComposeRef.current !== null) {
          setDraft(stashedComposeRef.current);
          stashedComposeRef.current = null;
        }
      }
      capturePreResizeScroll();
      setReplyTo(item);
    },
    [editingItem, capturePreResizeScroll, openKeyboard],
  );

  const handleCopy = useCallback((item: Annotation) => {
    const content = [item.quote?.exact, item.note].filter(Boolean).join("\n\n");
    if (content && typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(content).catch(() => {});
    }
    showToast("Copied to clipboard");
  }, []);

  const handleDelete = useCallback(
    (item: Annotation) => {
      setContextMenu(null);
      if (replyTo?.id === item.id) cancelReply();
      if (editingItem?.id === item.id) cancelEditing();
      if (deletingIds.has(item.id)) return;

      const commitDelete = async () => {
        try {
          await editAnnotation(session, item, { deletedAt: Date.now() });
        } catch (error) {
          reportError(error);
          setDeletingIds((prev) => {
            if (!prev.has(item.id)) return prev;
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
          return;
        }
        setDeletingIds((prev) => {
          if (!prev.has(item.id)) return prev;
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        const noun = item.quote ? "highlight" : "note";
        showToast(
          (count) =>
            count === 1
              ? `${item.quote ? "Highlight" : "Note"} deleted`
              : `${count} ${noun}s deleted`,
          {
            label: "Undo",
            run: () => {
              void saveAnnotation(session, {
                ...item,
                deletedAt: undefined,
                updatedAt: Date.now(),
              }).catch(reportError);
              setRestoredIds(new Set([item.id]));
              window.clearTimeout(restoreClearTimerRef.current);
              restoreClearTimerRef.current = window.setTimeout(() => {
                setRestoredIds(new Set());
              }, 900);
            },
            done: "Restored",
          },
          { key: `delete-${noun}` },
        );
      };

      if (reduced) {
        void commitDelete();
        return;
      }

      setDeletingIds((prev) => new Set(prev).add(item.id));
      window.setTimeout(() => void commitDelete(), 265);
    },
    [
      replyTo,
      cancelReply,
      editingItem,
      cancelEditing,
      deletingIds,
      session,
      reduced,
    ],
  );

  const handleJump = useCallback(
    (item: Annotation) => {
      setContextMenu(null);
      const recentlyDismissed =
        performance.now() - pinnedScroll.getLastDismissAt() < 320;
      if (typing || kbYRef.current > 2 || recentlyDismissed) {
        if (typing) closeKeyboard();
        return;
      }
      if (item.quote) {
        onReveal(item.id);
      }
    },
    [typing, closeKeyboard, pinnedScroll, onReveal],
  );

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
    onProgress: applyProgress,
    getProgress: () => progressRef.current,
    onDismiss: onClose,
    onCancel: () => animateProgress(1),
  });

  const composerDragHandlers = useInteractiveKeyboardDismiss({
    enabled: typing,
    nativeKeyboard: true,
    keyboardHeight: FALLBACK_KEYBOARD_HEIGHT,
    inputRef,
    getHeight: keyboard.getHeight,
    setHeight: keyboard.setHeight,
    stopAnimation: keyboard.stop,
    onScrubStart: () => pinnedScroll.handleKeyboardStart(0),
    onDismiss: closeKeyboard,
    onSnapBack: (targetHeight, velocity) =>
      keyboard.animateTo(targetHeight, velocity),
  });

  const handleDesktopContextMenu = useCallback(
    (item: Annotation, clientX: number, clientY: number) => {
      const vw = typeof window !== "undefined" ? window.innerWidth : 390;
      const vh = typeof window !== "undefined" ? window.innerHeight : 844;
      setMenuOpen(false);
      setContextMenu({
        item,
        x: Math.min(Math.max(12, clientX), vw - 204),
        y: Math.min(Math.max(64, clientY), vh - 220),
      });
    },
    [],
  );

  const activeFilterCount =
    (order === "reading" ? 1 : 0) +
    (kind !== "all" ? 1 : 0) +
    (inkFilter ? 1 : 0);

  const subtitle = useMemo(() => {
    const countLabel = `${visibleItems.length} ${visibleItems.length === 1 ? "entry" : "entries"}`;
    if (order === "reading") return `In article · ${countLabel}`;
    if (kind !== "all") {
      return `${kind === "notes" ? "Notes" : "Quotes"} · ${countLabel}`;
    }
    return countLabel;
  }, [visibleItems.length, order, kind]);

  const trimmedDraft = draft.trim();
  const canSubmit = editingItem
    ? (trimmedDraft.length > 0 || Boolean(editingItem.quote)) &&
      trimmedDraft !== editingItem.note.trim()
    : trimmedDraft.length > 0;
  const showActionButton = Boolean(editingItem) || trimmedDraft.length > 0;

  const bannerInfo = useMemo(() => {
    if (editingItem) {
      const accent = editingItem.quote
        ? INK_SOLID[editingItem.colour ?? "yellow"]
        : "var(--fg)";
      return {
        isEdit: true,
        accent,
        heading: editingItem.note.trim() ? "Editing note" : "Add note",
        preview: editingItem.note.trim() || editingItem.quote?.exact || "",
        serif: !editingItem.note.trim() && Boolean(editingItem.quote),
      };
    }
    if (replyTo) {
      const accent = replyTo.quote
        ? INK_SOLID[replyTo.colour ?? "yellow"]
        : "var(--fg-2)";
      return {
        isEdit: false,
        accent,
        heading: replyTo.quote
          ? replyTo.note.trim()
            ? "Replying to passage"
            : "Add note to passage"
          : "Replying to note",
        preview: replyTo.quote?.exact ?? replyTo.note,
        serif: Boolean(replyTo.quote),
      };
    }
    return null;
  }, [editingItem, replyTo]);

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notebook"
      data-arctic-stream-notebook=""
      className="asn-root"
    >
      <div ref={scrimRef} aria-hidden className="asn-scrim" />

      <div ref={layerRef} className="asn-layer">
        <div ref={edgeShadowRef} aria-hidden className="asn-edge-shadow" />

        <section
          ref={setNotebookEl}
          aria-label="Article notebook"
          className="asn-surface"
        >
          <div
            data-edge-swipe=""
            {...edgeHandlers}
            style={{
              top: "calc(env(safe-area-inset-top, 0px) + 56px)",
              bottom: `${effectiveComposerHeight + 16}px`,
            }}
            className="asn-edge-swipe"
          />

          <div
            ref={scrollerRef}
            data-stream-scroll=""
            onScroll={handleScroll}
            {...surfaceHandlers}
            onClick={() => {
              if (menuOpen) setMenuOpen(false);
              if (contextMenu) setContextMenu(null);
              if (typing) closeKeyboard();
            }}
            className="asn-scroll"
            style={{
              paddingTop:
                "calc(env(safe-area-inset-top, 0px) + 64px + var(--kb-top-comp, 0px))",
              paddingBottom: `calc(${effectiveComposerHeight + 18}px + var(--kb-bottom-comp, 0px))`,
            }}
          >
            <div ref={trackRef} className="asn-track">
              {annotations.length === 0 ? (
                <div className="asn-empty">
                  <p className="asn-empty-copy">
                    Write a thought below or select a passage in the article to
                    highlight it.
                  </p>
                </div>
              ) : rows.length === 0 ? (
                <div className="asn-empty">
                  <p className="asn-empty-filter">
                    Nothing matches these filters.
                  </p>
                  <button
                    type="button"
                    className="asn-empty-reset"
                    onClick={(event) => {
                      event.stopPropagation();
                      setKind("all");
                      setInkFilter(null);
                    }}
                  >
                    Show everything
                  </button>
                </div>
              ) : (
                <div ref={listContainerRef} className="asn-list">
                  {rows.map((row) =>
                    row.kind === "header" ? (
                      <div
                        key={row.key}
                        data-inline-header={row.sectionKey}
                        data-inline-header-label={row.label}
                        className="asn-section-row"
                      >
                        <span className="asn-inline-pill">{row.label}</span>
                      </div>
                    ) : (
                      <ArcticStreamEntry
                        key={row.key}
                        item={row.item}
                        isNew={row.item.id === justSentId}
                        isDeleting={deletingIds.has(row.item.id)}
                        isRestored={restoredIds.has(row.item.id)}
                        isEdited={
                          editedIds.has(row.item.id) ||
                          row.item.updatedAt > row.item.createdAt + 1500
                        }
                        disableLift={typing}
                        reducedMotion={reduced}
                        onJump={handleJump}
                        onEdit={handleStartEdit}
                        onReply={handleStartReply}
                        onCopy={handleCopy}
                        onDelete={handleDelete}
                        onDesktopContextMenu={handleDesktopContextMenu}
                      />
                    ),
                  )}
                </div>
              )}
            </div>
          </div>

          <div aria-hidden className="asn-edge-top" />

          <div aria-hidden className="asn-sticky-wrap">
            <div
              ref={floatingHeaderWrapRef}
              data-floating-header=""
              className="asn-sticky-inner"
            >
              <span ref={floatingHeaderTextRef} className="asn-sticky-pill" />
            </div>
          </div>

          <header className="asn-header">
            <button
              type="button"
              data-notebook-back=""
              aria-label="Back to article"
              onClick={onClose}
              className="asn-icon-btn asn-glass"
            >
              <ChevronLeft size={21} strokeWidth={2.1} />
            </button>

            <button
              type="button"
              data-toggle-menu-title=""
              aria-expanded={menuOpen}
              onClick={(event) => {
                event.stopPropagation();
                setContextMenu(null);
                setMenuOpen((shown) => !shown);
              }}
              className="asn-title-pill asn-glass"
            >
              <span className="asn-title-main">Notebook</span>
              <span className="asn-title-sub">{subtitle}</span>
            </button>

            <button
              type="button"
              data-toggle-filters=""
              aria-label="Sort and filter notebook"
              aria-expanded={menuOpen}
              onClick={(event) => {
                event.stopPropagation();
                setContextMenu(null);
                setMenuOpen((shown) => !shown);
              }}
              className="asn-icon-btn asn-glass"
            >
              <SlidersHorizontal size={16.5} strokeWidth={1.9} />
              {activeFilterCount > 0 && (
                <span aria-hidden className="asn-filter-dot" />
              )}
            </button>
          </header>

          {menuOpen && (
            <div
              data-filter-popover=""
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => event.stopPropagation()}
              className="asn-filter-popover asn-popover"
            >
              <div className="asn-filter-group">
                <div className="asn-filter-label-row">
                  <span className="asn-filter-label">Order</span>
                </div>
                <div className="asn-seg asn-seg-2">
                  {(
                    [
                      ["time", "Stream"],
                      ["reading", "In article"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      data-order-option={value}
                      data-active={order === value}
                      aria-pressed={order === value}
                      className="asn-seg-btn"
                      onClick={() => setOrder(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="asn-filter-group">
                <div className="asn-filter-label-row">
                  <span className="asn-filter-label">Show</span>
                </div>
                <div className="asn-seg asn-seg-3">
                  {(
                    [
                      ["all", "All"],
                      ["notes", "Notes"],
                      ["quotes", "Quotes"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      data-kind-filter={value}
                      data-active={kind === value}
                      aria-pressed={kind === value}
                      className="asn-seg-btn"
                      onClick={() => setKind(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="asn-filter-group">
                <div className="asn-filter-label-row">
                  <span className="asn-filter-label">Ink</span>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      className="asn-filter-reset"
                      onClick={() => {
                        setOrder("time");
                        setKind("all");
                        setInkFilter(null);
                      }}
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="asn-ink-row">
                  <InkSwatches
                    swatches={ARCTIC_SWATCHES}
                    label="Filter by ink"
                    className="colours"
                    buttonClassName="colour"
                    dimOthers={Boolean(inkFilter)}
                    isChosen={(colour) => inkFilter === colour}
                    nameOf={(colour, chosen) =>
                      chosen ? `Clear ${colour} filter` : `Filter by ${colour}`
                    }
                    onChoose={(picked) =>
                      setInkFilter((cur) => (cur === picked ? null : picked))
                    }
                  />
                  {inkFilter && (
                    <button
                      type="button"
                      aria-label="Clear ink filter"
                      className="asn-ink-clear"
                      onClick={() => setInkFilter(null)}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div
            ref={bottomEdgeRef}
            aria-hidden
            className="asn-edge-bottom"
            style={{ height: `${effectiveComposerHeight + 12}px` }}
          />

          <ScrollToBottomButton
            enabled={order === "time"}
            composerHeight={effectiveComposerHeight}
            bindVisibility={setScrollBtnVisRef}
            onClick={() => scrollToBottom(true)}
          />

          <div ref={composerDockRef} className="asn-composer-dock">
            {bannerInfo && (
              <div
                data-reply-banner={!bannerInfo.isEdit ? "true" : undefined}
                data-edit-banner={bannerInfo.isEdit ? "true" : undefined}
                className="asn-banner-wrap"
              >
                <div
                  style={{ "--reply-ink": bannerInfo.accent } as CSSProperties}
                  className="asn-banner asn-glass"
                >
                  <span aria-hidden className="asn-banner-bar" />
                  <div className="asn-banner-text">
                    <div className="asn-banner-heading">
                      {bannerInfo.isEdit && <Pencil size={10} />}
                      <span>{bannerInfo.heading}</span>
                    </div>
                    <p
                      data-serif={bannerInfo.serif}
                      className="asn-banner-preview"
                    >
                      {bannerInfo.preview}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={
                      bannerInfo.isEdit ? "Cancel editing" : "Cancel reply"
                    }
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      if (bannerInfo.isEdit) cancelEditing();
                      else cancelReply();
                    }}
                    className="asn-banner-close"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            <div
              ref={composerPillRef}
              data-composer-pill=""
              {...composerDragHandlers}
              className="asn-pill asn-glass"
            >
              <div className="asn-pill-inner">
                <textarea
                  ref={inputRef}
                  data-stream-input=""
                  rows={1}
                  enterKeyHint="enter"
                  aria-label={editingItem ? "Edit note" : "Write a note"}
                  value={draft}
                  placeholder={
                    editingItem
                      ? "Edit note…"
                      : replyTo
                        ? "Write a note on this passage…"
                        : "Write a thought…"
                  }
                  onFocus={() => openKeyboard()}
                  onBlur={() => setTyping(false)}
                  onChange={(event) => setDraft(event.target.value)}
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
                  className="asn-textarea"
                />

                <button
                  type="button"
                  data-stream-send=""
                  data-hidden={!showActionButton}
                  aria-label={editingItem ? "Save changes" : "Save note"}
                  disabled={!canSubmit}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleSend()}
                  className="asn-send-btn"
                >
                  {editingItem ? (
                    <Check size={17} strokeWidth={2.6} />
                  ) : (
                    <ArrowUp size={17} strokeWidth={2.5} />
                  )}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {contextMenu &&
        createPortal(
          <div
            className="asn-ctx-backdrop"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setContextMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setContextMenu(null);
            }}
          >
            <div
              role="menu"
              aria-label="Entry actions"
              data-entry-context-menu=""
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => event.stopPropagation()}
              className="asn-ctx-menu asn-popover"
            >
              {contextMenu.item.quote && (
                <button
                  type="button"
                  role="menuitem"
                  className="asn-ctx-item"
                  onClick={() => handleJump(contextMenu.item)}
                >
                  <BookOpen size={16} />
                  <span>Jump to passage</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="asn-ctx-item"
                onClick={() => handleStartEdit(contextMenu.item)}
              >
                <Pencil size={16} />
                <span>
                  {contextMenu.item.note.trim() ? "Edit" : "Add note"}
                </span>
              </button>
              {contextMenu.item.quote && (
                <button
                  type="button"
                  role="menuitem"
                  className="asn-ctx-item"
                  onClick={() => handleStartReply(contextMenu.item)}
                >
                  <CornerUpLeft size={16} />
                  <span>Reply</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="asn-ctx-item"
                onClick={() => {
                  handleCopy(contextMenu.item);
                  setContextMenu(null);
                }}
              >
                <Copy size={16} />
                <span>Copy</span>
              </button>
              <div className="asn-ctx-sep" />
              <button
                type="button"
                role="menuitem"
                data-danger="true"
                className="asn-ctx-item"
                onClick={() => handleDelete(contextMenu.item)}
              >
                <Trash2 size={16} />
                <span>Delete</span>
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>,
    document.body,
  );
}

const ScrollToBottomButton = memo(function ScrollToBottomButton({
  enabled,
  composerHeight,
  bindVisibility,
  onClick,
}: {
  enabled: boolean;
  composerHeight: number;
  bindVisibility: { current: ((shown: boolean) => void) | null };
  onClick: () => void;
}) {
  const [visible, setVisible] = useState(false);

  useLayoutEffect(() => {
    bindVisibility.current = setVisible;
    return () => {
      bindVisibility.current = null;
    };
  }, [bindVisibility]);

  const shown = visible && enabled;
  return (
    <button
      type="button"
      data-scroll-bottom=""
      data-visible={shown}
      aria-label="Scroll to newest"
      tabIndex={shown ? 0 : -1}
      onClick={onClick}
      style={{ bottom: `${composerHeight + 10}px` }}
      className="asn-scroll-bottom asn-glass"
    >
      <ArrowDown size={18} strokeWidth={2} />
    </button>
  );
});

const ArcticStreamEntry = memo(function ArcticStreamEntry({
  item,
  isNew,
  isDeleting,
  isRestored,
  isEdited,
  disableLift,
  reducedMotion,
  onJump,
  onEdit,
  onReply,
  onCopy,
  onDelete,
  onDesktopContextMenu,
}: {
  item: Annotation;
  isNew: boolean;
  isDeleting: boolean;
  isRestored: boolean;
  isEdited: boolean;
  disableLift: boolean;
  reducedMotion: boolean;
  onJump: (item: Annotation) => void;
  onEdit: (item: Annotation) => void;
  onReply: (item: Annotation) => void;
  onCopy: (item: Annotation) => void;
  onDelete: (item: Annotation) => void;
  onDesktopContextMenu: (
    item: Annotation,
    clientX: number,
    clientY: number,
  ) => void;
}) {
  const isStandalone = !item.quote;
  const ink = item.quote ? INK_SOLID[item.colour ?? "yellow"] : "var(--fg-2)";
  const time = compactTime(item.createdAt);

  const rowWrapRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const replyBadgeRef = useRef<HTMLSpanElement>(null);

  const liftRef = useLiftMenu({
    label: item.quote ? "Actions for highlight" : "Actions for note",
    disabled: disableLift || isDeleting,
    items: (): LiftMenuItem[] => {
      const list: LiftMenuItem[] = [];
      if (item.quote) {
        list.push({
          label: "Jump to passage",
          icon: BookOpen,
          when: "leaving",
          onSelect: () => onJump(item),
        });
      }
      list.push({
        label: item.note.trim() ? "Edit" : "Add note",
        icon: Pencil,
        onSelect: () => onEdit(item),
      });
      if (item.quote) {
        list.push({
          label: "Reply",
          icon: CornerUpLeft,
          onSelect: () => onReply(item),
        });
      }
      list.push(
        {
          label: "Copy",
          icon: Copy,
          onSelect: () => onCopy(item),
        },
        { type: "separator" },
        {
          label: "Delete",
          icon: Trash2,
          destructive: true,
          onSelect: () => onDelete(item),
        },
      );
      return list;
    },
  });

  // Restore bloom on mount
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

  // Delete shrink + collapse with cleanup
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
    if (wrap) {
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
  }, [isDeleting, reducedMotion]);

  // Swipe-left to reply on passages (or edit on standalone thoughts)
  const { swiping, handlers: swipeHandlers } = useSwipeAction({
    targetRef: articleRef,
    badgeRef: replyBadgeRef,
    disabled: disableLift || isDeleting,
    onTrigger: () => (item.quote ? onReply(item) : onEdit(item)),
  });

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const pointerType = (event.nativeEvent as PointerEvent).pointerType;
      if (pointerType === "touch" || pointerType === "pen") return;
      event.preventDefault();
      event.stopPropagation();
      onDesktopContextMenu(item, event.clientX, event.clientY);
    },
    [item, onDesktopContextMenu],
  );

  return (
    <div
      ref={rowWrapRef}
      data-entry-row=""
      data-annotation-id={item.id}
      className="asn-entry-wrap"
    >
      <div
        ref={liftRef}
        {...swipeHandlers}
        onContextMenu={handleContextMenu}
        data-standalone={isStandalone}
        className="asn-entry-slot"
      >
        {swiping && (
          <span
            ref={replyBadgeRef}
            aria-hidden
            style={{ opacity: 0, transform: "translateY(-50%) scale(0.55)" }}
            className="asn-swipe-badge"
          >
            {item.quote ? <CornerUpLeft size={16} /> : <Pencil size={15} />}
          </span>
        )}

        {isStandalone ? (
          <article
            ref={articleRef}
            data-lift-preview=""
            data-stream-entry={item.id}
            data-restored={isRestored || undefined}
            className="asn-thought"
          >
            <p className="asn-thought-text">
              <span>{item.note}</span>
              <span className="asn-thought-meta">
                {isEdited ? "edited · " : ""}
                {time}
              </span>
            </p>
          </article>
        ) : (
          <article
            ref={articleRef}
            data-lift-preview=""
            data-stream-entry={item.id}
            data-restored={isRestored || undefined}
            style={{ "--entry-ink": ink } as CSSProperties}
            className="asn-card"
          >
            <div className="asn-quote-box">
              <span aria-hidden className="asn-quote-bar" />
              <p className="asn-quote-text">{item.quote!.exact}</p>
            </div>

            {item.note.trim() ? (
              <div className="asn-card-body">
                <p className="asn-card-note">{item.note}</p>
                <div className="asn-card-foot">
                  <span>
                    {isEdited ? "edited · " : ""}
                    {time}
                  </span>
                  <button
                    type="button"
                    data-entry-jump={item.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onJump(item);
                    }}
                    className="asn-jump-btn"
                  >
                    <span>Jump</span>
                    <ArrowUpRight size={12} />
                  </button>
                </div>
              </div>
            ) : (
              <div className="asn-card-foot">
                <span>{time}</span>
                <button
                  type="button"
                  data-entry-jump={item.id}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onJump(item);
                  }}
                  className="asn-jump-btn"
                >
                  <span>Jump</span>
                  <ArrowUpRight size={12} />
                </button>
              </div>
            )}
          </article>
        )}
      </div>
    </div>
  );
});
