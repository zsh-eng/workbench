import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";
import { HighlightBody, NotebookNote } from "./NotebookNote";
import { DesktopNotebookNote, NotebookNoteBody } from "./DesktopNotebookNote";
import { NotebookCountIcon } from "./shared/NotebookCountIcon";
import type { Note, NoteAnchor, NoteTarget } from "@/types/note";
import type { Highlight } from "@/types/highlight";
import type { HighlightColor } from "@/lib/highlight-constants";
import { NotebookFilters, type NotebookKindFilter } from "./NotebookFilters";
import { useReaderNotes } from "./hooks/use-reader-notes";
import {
  useNotebookDeletion,
  type NotebookEntryRef,
} from "./hooks/use-notebook-deletion";
import { deleteHighlight, restoreHighlight } from "@/data/highlights";
import { highlightKeys } from "@/hooks/use-highlights-query";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { READING_STATUS_TOAST_ID } from "./hooks/use-reader-status-prompt";
import {
  createNoteLocationResolver,
  highlightNoteTarget,
  MARGIN_NOTE_FALLBACK_TOP,
  marginPlacement,
  noteMarginTop,
} from "./note-locations";
import {
  IslandNote,
  IslandNotice,
  IslandSurface,
  IslandTools,
  notebookHighlights,
  type IslandNoticeState,
} from "./NotesIsland";
import type {
  ReaderSessionState,
  ReaderSessionResources,
} from "./hooks/use-reader-session";
import type { ChapterEntry } from "./types";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import {
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  CornerUpLeft,
  Keyboard,
  NotebookText,
  X,
} from "lucide-react";
import { KeyboardDock, useKeyboardDock } from "@/components/ui/keyboard-dock";
import { MobileStreamNotebook } from "./MobileStreamNotebook";
import { deviceClass } from "@workbench/elements/size-class";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { MOTION } from "@/lib/motion";
import { UNDO_SECONDS } from "@/components/UndoToast";
import {
  useLayoutEffect,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
  type RefObject,
} from "react";

interface Location {
  page: number;
  chapter: string;
}
/** Book-scoped notebook UI; durable capture is owned by useReaderNotes. */
const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** "2 notes, 1 highlight": what a notebook holds, in words. */
function holdings(entries: readonly { kind: string }[]): string {
  const notes = entries.filter((entry) => entry.kind === "note").length;
  const highlights = entries.length - notes;
  if (!notes) return plural(highlights, "highlight");
  if (!highlights) return plural(notes, "note");
  return `${plural(notes, "note")}, ${plural(highlights, "highlight")}`;
}

type NotebookOrder = "time" | "chapter";

/** The notebook's order: by when entries were made, or by place in the book. */
function NotebookOrderMenu({
  order,
  onChange,
  className,
}: {
  order: NotebookOrder;
  onChange: (order: string) => void;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Notebook order"
        className={cn(
          "relative flex shrink-0 items-center justify-center rounded-full before:absolute before:content-[''] before:-inset-1.5 text-muted-foreground hover:bg-muted",
          className,
        )}
      >
        <ArrowUpDown size={15} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={order} onValueChange={onChange}>
          <DropdownMenuRadioItem value="time" closeOnClick>
            By time
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="chapter" closeOnClick>
            By chapter
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ReaderNotes({
  bookId,
  chapters,
  chapterAccess,
  pagination,
  locateAnchors,
  highlights,
  onVisitHighlight,
  location,
  currentChapterIndex,
  children,
  notebook,
  setNotebook,
  open,
  onActiveChange,
  onMobileComposerPresenceChange,
  onDraftPresenceChange,
  onReturnToReading,
  onVisit,
  margin,
  desktop,
  embeddedNotebook = false,
  jotDock = false,
  commentPosition,
  quote: incomingTarget,
  onClearQuote,
  mobileAnnotation,
}: {
  mobileAnnotation?: {
    identity: object;
    tools: ReactNode;
    /**
     * Where the tools sit. "top" leaves the bottom edge to something that
     * belongs there, as the phone's selection menu moves when it has no room.
     */
    dock?: "top" | "bottom";
    /** The existing highlight being edited, if any. */
    highlightId?: string;
    /** The whole passage as Copy writes it: canonical chapter text, which
     * runs past the page when the passage does. Read at the tap. */
    copyText: () => string;
    captureTarget: () => NoteTarget | null;
    close: () => void;
  };
  bookId: string;
  /** The book's highlights. Those without a note join the notebook. */
  highlights: Highlight[];
  onVisitHighlight: (highlight: Highlight) => void;
  chapters: ChapterEntry[];
  chapterAccess: ReaderSessionResources["chapterAccess"];
  pagination: ReaderSessionState["pagination"];
  locateAnchors: ReaderSessionResources["locateAnchors"];
  children: (panel: ReactNode) => ReactNode;
  notebook: boolean;
  setNotebook: (open: boolean) => void;
  commentPosition: { top: number; page: number };
  desktop: boolean;
  embeddedNotebook?: boolean;
  /**
   * Jot on a phone as a keyboard dock, not the island's composer: the
   * field is a bar over the keyboard, and a button beside it shows the
   * entries in the keyboard's place, never taller. The Notebook stays its
   * sheet. Reader passes `auto` on a phone. In Debug mode, `?jot=island`
   * passes `false` (the composer it replaced) and `?keyboard=system` passes
   * `system`, for tests without an on-screen keyboard.
   */
  jotDock?: false | "auto" | "system";
  quote: NoteTarget | null;
  onClearQuote: () => void;
  margin: {
    width: number;
    location: Location;
    enabled: boolean;
    /** Scroll mode: notes move with their passages instead of clamping. */
    follow?: boolean;
  };
  location: Location;
  currentChapterIndex: number;
  open: boolean;
  onActiveChange: (active: boolean) => void;
  onMobileComposerPresenceChange: (present: boolean) => void;
  /** Whether an unsent compose draft has text, for the footer capsule. */
  onDraftPresenceChange: (present: boolean) => void;
  /** Saving a note on the phone returns to plain reading. */
  onReturnToReading: () => void;
  onVisit: (page: number) => void;
}) {
  const reduceMotion = useReducedMotion();
  const docked = !desktop && Boolean(jotDock);
  // The dock's panel shows entries under the Jot field; mobile Notebook uses MobileStreamNotebook.
  const dockPanel = docked;
  const embedded = docked;
  // Book order by default, so the notebook opens where you are reading.
  const [order, setOrder] = useState<NotebookOrder>("chapter");
  const [kindFilter, setKindFilter] = useState<NotebookKindFilter>("all");
  const [colorFilter, setColorFilter] = useState<HighlightColor[]>([]);
  const [notice, setNotice] = useState<IslandNoticeState | null>(null);
  // A tapped passage with a note shows the note; Palette asks for its colours.
  const [toolsRequested, setToolsRequested] = useState(false);
  const notes = useReaderNotes(bookId);
  const queryClient = useQueryClient();
  const removeNote = notes.remove;
  const restoreNote = notes.restore;
  // Notes and highlights share one deletion stack, so Undo follows the order.
  const removeEntry = useCallback(
    async (entry: NotebookEntryRef) => {
      if (entry.kind === "note") return removeNote(entry.id);
      try {
        await deleteHighlight(entry.id);
      } catch {
        toast.error("Couldn’t delete the highlight.", {
          id: "highlight-delete-failed",
        });
        return false;
      }
      await queryClient.invalidateQueries({
        queryKey: highlightKeys.book(bookId),
      });
      return true;
    },
    [removeNote, queryClient, bookId],
  );
  const restoreEntry = useCallback(
    async (entry: NotebookEntryRef) => {
      if (entry.kind === "note") return restoreNote(entry.id);
      await restoreHighlight(entry.id);
      await queryClient.invalidateQueries({
        queryKey: highlightKeys.book(bookId),
      });
    },
    [restoreNote, queryClient, bookId],
  );
  const { deleteEntry, restoredEntries } = useNotebookDeletion({
    remove: removeEntry,
    restore: restoreEntry,
    shortcutEnabled:
      (desktop ? open && notebook : notebook) && !notes.editingId,
  });
  const composerDraft = desktop ? notes.composeDraft : notes.draft;
  const inlineEditing = desktop && Boolean(notes.editingId);
  const draft = composerDraft?.content ?? "";
  const hasDraftText = draft.trim().length > 0;
  const target = composerDraft?.target;
  const editedNote = useMemo(
    () =>
      notes.editingId
        ? notes.notes.find((note) => note.id === notes.editingId)
        : undefined,
    [notes.notes, notes.editingId],
  );
  const editQuote =
    !desktop && editedNote?.kind === "note" ? editedNote.quote : undefined;
  const quote = editQuote
    ? { selectedText: editQuote.text, color: editQuote.color }
    : target?.kind === "highlight"
      ? { selectedText: target.quote.text, color: target.quote.color }
      : target?.kind === "selection"
        ? { selectedText: target.text, color: "invisible" }
        : null;
  const composeHasText = Boolean(notes.composeDraft?.content.trim());
  useEffect(() => {
    onDraftPresenceChange(composeHasText);
  }, [composeHasText, onDraftPresenceChange]);

  // Notes Island: one phone surface, in this order of priority. The notebook
  // sheet and the desktop margin use their own surfaces.
  const annotationNote = useMemo(() => {
    const highlightId = mobileAnnotation?.highlightId;
    if (!highlightId) return undefined;
    return notes.notes
      .filter(
        (note): note is Extract<Note, { kind: "note" }> =>
          note.kind === "note" && note.highlightId === highlightId,
      )
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  }, [notes.notes, mobileAnnotation?.highlightId]);
  const composing = !desktop && !embeddedNotebook && open && !notebook;
  // A recent status confirmation would cover the composer and its check.
  useEffect(() => {
    if (composing) toast.dismiss(READING_STATUS_TOAST_ID);
  }, [composing]);
  const islandState: "none" | "compose" | "note" | "tools" | "notice" =
    desktop || embeddedNotebook || notebook
      ? "none"
      : composing
        ? // The dock is the composer, and the island waits under it.
          docked
          ? "none"
          : "compose"
        : mobileAnnotation
          ? annotationNote && !toolsRequested
            ? "note"
            : "tools"
          : notice
            ? "notice"
            : "none";
  const islandDock =
    islandState === "tools" ? (mobileAnnotation?.dock ?? "bottom") : "bottom";
  // Keep reading chrome suppressed through exit, including quick dismiss/reopen.
  useLayoutEffect(() => {
    if (desktop) onMobileComposerPresenceChange(false);
    else if (islandState !== "none") onMobileComposerPresenceChange(true);
  }, [desktop, islandState, onMobileComposerPresenceChange]);
  useLayoutEffect(
    () => () => onMobileComposerPresenceChange(false),
    [onMobileComposerPresenceChange],
  );
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(
      () => setNotice(null),
      notice.undo ? UNDO_SECONDS * 1000 : 1550,
    );
    return () => clearTimeout(timer);
  }, [notice]);
  const resolver = useMemo(
    () =>
      createNoteLocationResolver(
        chapters,
        chapterAccess,
        pagination.paginationConfig,
      ),
    [chapters, chapterAccess, pagination.paginationConfig],
  );
  const resolved = useMemo(
    () =>
      (!pagination.spread || pagination.status === "idle"
        ? []
        : notes.notes
      ).map((note) => ({
        note,
        anchor: resolver.resolve(note.anchor),
      })),
    [notes.notes, resolver, pagination.status, pagination.spread],
  );
  // A highlight with a note is already shown by that note's quote.
  const unnotedHighlights = useMemo(
    () => notebookHighlights(notes.notes, highlights),
    [highlights, notes.notes],
  );
  const resolvedHighlights = useMemo(
    () =>
      (!pagination.spread || pagination.status === "idle"
        ? []
        : unnotedHighlights
      ).map((highlight) => ({
        highlight,
        anchor: resolver.resolve(highlightNoteTarget(highlight, true).anchor),
      })),
    [unnotedHighlights, resolver, pagination.status, pagination.spread],
  );
  useEffect(() => {
    if (!resolvedHighlights.length) return;
    locateAnchors(
      resolvedHighlights.flatMap(({ highlight, anchor }) =>
        anchor ? [{ id: highlight.id, anchor }] : [],
      ),
      "notebook-highlights",
    );
  }, [resolvedHighlights, locateAnchors]);
  useEffect(() => {
    if (!resolved.length) return;
    locateAnchors(
      resolved.flatMap(({ note, anchor }) =>
        anchor ? [{ id: note.id, anchor }] : [],
      ),
    );
  }, [resolved, locateAnchors]);
  // Margin notes sit beside their passages. Measure after the new spread is
  // in the page and before it is painted; during render the page still shows
  // the previous spread.
  const [marginTops, setMarginTops] = useState<Record<string, number>>({});
  const marginAsideRef = useRef<HTMLElement>(null);
  // Scroll mode: the scroll offset the tops were measured at.
  const marginScrollTopRef = useRef(0);
  useLayoutEffect(() => {
    marginScrollTopRef.current =
      document.querySelector("[data-reader-scroll-stage]")?.scrollTop ?? 0;
    if (marginAsideRef.current) marginAsideRef.current.style.translate = "";
    // oxlint-disable-next-line react/set-state-in-effect -- Position notes after reading their anchors from the mounted page.
    setMarginTops(
      Object.fromEntries(
        resolved.map(({ note, anchor }) => [note.id, noteMarginTop(anchor)]),
      ),
    );
  }, [resolved]);
  // In scroll mode the notes move with the text between measurements.
  const marginFollow = margin.follow ?? false;
  useEffect(() => {
    if (!marginFollow) return;
    const onScroll = (event: Event) => {
      const scroller = event.target;
      const aside = marginAsideRef.current;
      if (
        !aside ||
        !(scroller instanceof HTMLElement) ||
        !scroller.hasAttribute("data-reader-scroll-stage")
      )
        return;
      aside.style.translate = `0 ${marginScrollTopRef.current - scroller.scrollTop}px`;
    };
    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    return () =>
      document.removeEventListener("scroll", onScroll, { capture: true });
  }, [marginFollow]);
  const handledTarget = useRef<NoteTarget | null>(null);
  useEffect(() => {
    if (
      !notes.ready ||
      notes.saving ||
      notes.editingId ||
      !incomingTarget ||
      handledTarget.current === incomingTarget
    )
      return;
    handledTarget.current = incomingTarget;
    notes.change(draft, incomingTarget);
    onClearQuote();
  }, [incomingTarget, notes.ready, draft, notes, onClearQuote]);
  const entries = useMemo(
    () =>
      resolved.map(({ note, anchor }) => ({
        id: note.id,
        kind: note.kind,
        text: note.kind === "note" ? note.content : "Bookmark",
        location: {
          page:
            anchor && pagination.status !== "recalculating"
              ? (pagination.anchorPages[note.id] ?? 0)
              : 0,
          chapter:
            chapters.find(
              (chapter) => chapter.spineItemId === note.anchor.spineItemId,
            )?.title ?? "Unknown chapter",
        },
        chapterIndex: chapters.findIndex(
          (chapter) => chapter.spineItemId === note.anchor.spineItemId,
        ),
        offset: note.anchor.startOffset,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        highlightId: note.kind === "note" ? note.highlightId : undefined,
        anchor: note.anchor as NoteAnchor | undefined,
        replyToNoteId: note.kind === "note" ? note.replyToNoteId : undefined,
        replyPreview: note.kind === "note" ? note.replyPreview : undefined,
        replyToPage: note.kind === "note" ? note.replyToPage : undefined,
        quote:
          note.kind === "note" && note.quote
            ? {
                selectedText: note.quote.text,
                // A highlight's colour can change after the note was written.
                color:
                  (note.highlightId &&
                    highlights.find(
                      (highlight) => highlight.id === note.highlightId,
                    )?.color) ||
                  note.quote.color,
              }
            : undefined,
        highlight: undefined as Highlight | undefined,
        top: marginTops[note.id] ?? MARGIN_NOTE_FALLBACK_TOP,
      })),
    [
      resolved,
      pagination.anchorPages,
      pagination.status,
      chapters,
      highlights,
      marginTops,
    ],
  );
  // The notebook gathers notes and the highlights that have no note.
  const notebookEntries = useMemo(() => {
    const pages = pagination.highlightAnchorPages;
    return [
      ...entries,
      ...resolvedHighlights.map(({ highlight, anchor }) => ({
        id: highlight.id,
        kind: "highlight" as const,
        text: "",
        location: {
          page:
            anchor && pagination.status !== "recalculating"
              ? (pages[highlight.id] ?? 0)
              : 0,
          chapter:
            chapters.find(
              (chapter) => chapter.spineItemId === highlight.spineItemId,
            )?.title ?? "Unknown chapter",
        },
        chapterIndex: chapters.findIndex(
          (chapter) => chapter.spineItemId === highlight.spineItemId,
        ),
        offset: highlight.startOffset,
        createdAt: highlight.createdAt,
        updatedAt: highlight.updatedAt ?? highlight.createdAt,
        highlightId: highlight.id,
        anchor: undefined as NoteAnchor | undefined,
        replyToNoteId: undefined as string | undefined,
        replyPreview: undefined as string | undefined,
        replyToPage: undefined as number | undefined,
        quote: { selectedText: highlight.selectedText, color: highlight.color },
        highlight,
        top: 0,
      })),
    ].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }, [
    entries,
    resolvedHighlights,
    pagination.highlightAnchorPages,
    pagination.status,
    chapters,
  ]);
  const filtering = kindFilter !== "all" || colorFilter.length > 0;
  // While filters are set, the phone notebook keeps the tallest list height it
  // has had, so the filter controls stay under the finger.
  const [filterHeight, setFilterHeight] = useState<number | null>(null);
  const holdListHeight = useCallback((active: boolean) => {
    setFilterHeight((height) =>
      active
        ? Math.max(
            height ?? 0,
            list.current?.getBoundingClientRect().height ?? 0,
          )
        : null,
    );
  }, []);
  const changeKindFilter = useCallback(
    (kind: NotebookKindFilter) => {
      holdListHeight(kind !== "all" || colorFilter.length > 0);
      setKindFilter(kind);
    },
    [colorFilter.length, holdListHeight],
  );
  const changeColorFilter = useCallback(
    (colors: HighlightColor[]) => {
      holdListHeight(kindFilter !== "all" || colors.length > 0);
      setColorFilter(colors);
    },
    [kindFilter, holdListHeight],
  );
  const shownEntries = useMemo(
    () =>
      notebookEntries.filter(
        (entry) =>
          (kindFilter === "all" ||
            (kindFilter === "highlights"
              ? entry.kind === "highlight"
              : entry.kind !== "highlight")) &&
          (!colorFilter.length ||
            colorFilter.includes(entry.quote?.color as HighlightColor)),
      ),
    [notebookEntries, kindFilter, colorFilter],
  );

  const [keyboardOpen, setKeyboardOpen] = useState(false);
  // Content width inside the island's 1 px border, 10 px from each edge.
  const [islandWidth, setIslandWidth] = useState(() =>
    Math.min(window.innerWidth - 22, 520),
  );
  useEffect(() => {
    if (desktop) return;
    const update = () => setIslandWidth(Math.min(window.innerWidth - 22, 520));
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [desktop]);
  // A new passage while writing folds the composer away; the draft stays and
  // the island offers to attach the passage to it.
  const annotationIdentity = mobileAnnotation?.identity;
  const seenAnnotation = useRef(annotationIdentity);
  useEffect(() => {
    if (desktop || seenAnnotation.current === annotationIdentity) return;
    seenAnnotation.current = annotationIdentity;
    setToolsRequested(false);
    if (!annotationIdentity) return;
    // The island owns the bottom edge; the reading chrome steps aside.
    onReturnToReading();
    // oxlint-disable-next-line react/set-state-in-effect -- Yield the sheet to the active annotation after the reader changes mode.
    setNotice(null);
    if (composing) onActiveChange(false);
  }, [
    desktop,
    annotationIdentity,
    composing,
    onActiveChange,
    onReturnToReading,
  ]);
  const composer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const sidebarInput = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // The phone sheet mounts the list after the notebook opens; its arrival
  // must rerun the effect that scrolls to the current chapter.
  const [listElement, setListElement] = useState<HTMLDivElement | null>(null);
  const listRef = useCallback((element: HTMLDivElement | null) => {
    // oxlint-disable-next-line react/immutability -- The callback ref also supplies the mounted list to scroll handlers.
    list.current = element;
    setListElement(element);
  }, []);
  const retainedEntry = useRef<{ id: string; offset: number } | null>(null);
  /** What scrolls the entries: the list, or in a phone sheet the sheet's
   * body, which scrolls them once the sheet is at full height. */
  const scrollerOf = useCallback(
    (container: HTMLElement) =>
      (embeddedNotebook &&
        container.closest<HTMLElement>("[data-detent-body]")) ||
      container,
    [embeddedNotebook],
  );

  const changeOrder = useCallback(
    (value: string) => {
      const container = list.current;
      const scroller = container && scrollerOf(container);
      const top = scroller?.getBoundingClientRect().top ?? 0;
      const row =
        container &&
        [...container.querySelectorAll<HTMLElement>("[data-note-id]")].find(
          (node) => node.getBoundingClientRect().bottom > top,
        );
      retainedEntry.current = row
        ? {
            id: row.dataset.noteId!,
            offset: row.getBoundingClientRect().top - top,
          }
        : null;
      setOrder(value === "chapter" ? "chapter" : "time");
    },
    [scrollerOf],
  );
  useLayoutEffect(() => {
    const retained = retainedEntry.current;
    const container = list.current;
    if (!retained || !container) return;
    const scroller = scrollerOf(container);
    const row = container.querySelector<HTMLElement>(
      `[data-note-id="${retained.id}"]`,
    );
    if (row)
      scroller.scrollTop +=
        row.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        retained.offset;
    retainedEntry.current = null;
  }, [order, scrollerOf]);

  // Position updates bypass React and Motion: scrolling must not wait for a
  // render or an animation. React only owns the keyboard-open layout variant.
  const tracksKeyboard = desktop
    ? false
    : embeddedNotebook || notebook
      ? false
      : islandState === "compose";
  useLayoutEffect(() => {
    const element = composer.current;
    const viewport = window.visualViewport;
    if (!tracksKeyboard || !element || !viewport) return;
    const update = () => {
      const inset = Math.max(
        0,
        window.innerHeight - viewport.height - viewport.offsetTop,
      );
      element.style.bottom = `${inset}px`;
      setKeyboardOpen(
        viewport.scale === 1 && window.innerHeight - viewport.height > 100,
      );
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("touchmove", update, { passive: true });
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("scroll", update);
      window.removeEventListener("touchmove", update);
      element.style.bottom = "";
      setKeyboardOpen(false);
    };
  }, [tracksKeyboard]);

  // Desktop keeps its panel mounted for the sidebar exit. Focus only when
  // the notebook opens; ordinary edits and the exit must not move focus. A
  // tablet raises its keyboard for a focused field, over half the notebook,
  // so there the field takes focus only when the notebook opens to write a
  // note (Note on a passage opens the composer first), not to read.
  const opensToWrite = useRef(false);
  useLayoutEffect(() => {
    if (!desktop || !open) {
      opensToWrite.current = false;
      return;
    }
    if (!notebook) {
      opensToWrite.current = true;
      return;
    }
    const write = opensToWrite.current;
    opensToWrite.current = false;
    if (write || deviceClass() === "desktop")
      sidebarInput.current?.focus({ preventScroll: true });
  }, [desktop, open, notebook]);

  const pauseEdit = notes.pauseEdit;
  useEffect(() => {
    if (
      !desktop ||
      (open && notebook) ||
      !notes.editingId ||
      notes.saving ||
      notes.error
    )
      return;
    void pauseEdit().catch(() => {});
  }, [
    desktop,
    open,
    notebook,
    notes.editingId,
    notes.saving,
    notes.error,
    pauseEdit,
  ]);

  const flush = notes.flush;
  const close = useCallback(() => {
    void flush().catch(() => {});
    sidebarInput.current?.blur();
    // The dock takes its own field's focus as it leaves.
    if (!docked) input.current?.blur();
    setNotebook(false);
    onActiveChange(false);
    mobileAnnotation?.close();
    setKeyboardOpen(false);
    setToolsRequested(false);
  }, [flush, setNotebook, onActiveChange, mobileAnnotation, docked]);
  const dock = useKeyboardDock({
    open: docked && composing,
    opensTo: "keyboard",
    fieldRef: input,
    keyboard: jotDock === "system" ? "system" : "auto",
  });
  // Without an on-screen keyboard the entries stay in view under the field.
  const dockEntriesShown =
    dock.mode === "panel" || (dock.mode === "keyboard" && dock.bare);
  // The entries are drawn when they are first shown, so Jot opens at once.
  const [dockEntriesDrawn, setDockEntriesDrawn] = useState(false);
  if (dockEntriesShown && !dockEntriesDrawn) setDockEntriesDrawn(true);
  if (!dock.present && dockEntriesDrawn) setDockEntriesDrawn(false);
  /** The entries took the keyboard's place at some point of this visit. */
  const dockPanelVisited = useRef(false);
  useLayoutEffect(()=>{if (dock.mode === "panel") dockPanelVisited.current = true;
  else if (!dock.present) dockPanelVisited.current = false;},[dock.mode,dock.present]);
  // The chrome stays away until the dock has gone, as it does for the
  // island, which may have a notice to show after it.
  const dockPresent = dock.present;
  const islandShown = useRef(false);
  useLayoutEffect(() => {
  islandShown.current = islandState !== "none";
  });
  useLayoutEffect(() => {
    if (!docked) return;
    if (dockPresent) onMobileComposerPresenceChange(true);
    else if (!islandShown.current) onMobileComposerPresenceChange(false);
  }, [docked, dockPresent, onMobileComposerPresenceChange]);
  // Escape puts the dock away. In the field it is the field's own: it
  // cancels an edit first.
  useEffect(() => {
    if (!docked || !composing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("textarea, [role=menu]")) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [docked, composing, close]);
  async function send() {
    // Where the dock goes afterwards is settled by what shows at the tap.
    // Entries that show only because no keyboard came are not a choice.
    const joinsEntries = docked && dock.mode === "panel";
    const returnsToEntries = docked && dockPanelVisited.current;
    const editing = Boolean(notes.editingId);
    const color = quote?.color;
    const words = draft.trim();
    if (!(await notes.send())) return;
    // The saved words fly from the field into the notice's mark.
    const field = input.current;
    const from =
      !desktop && field?.isConnected && words
        ? { rect: field.getBoundingClientRect(), text: words }
        : undefined;
    onClearQuote();
    mobileAnnotation?.close();
    if (notebook) {
      // A sheet keeps the field for the next note.
      sidebarInput.current?.focus();
      return;
    }
    // With the entries asked for, the note joins them. If they were looked
    // at on this visit, the keyboard gives way to them again. A note that
    // was only written returns to the page, as from the island.
    if (joinsEntries) return;
    if (returnsToEntries) {
      dock.show("panel");
      return;
    }
    close();
    if (desktop) return;
    setNotice({
      key: Date.now(),
      label: editing ? "Note updated" : "Saved to notebook",
      color: color as IslandNoticeState["color"],
      from,
    });
    onReturnToReading();
  }

  /** Opens the island composer within the user event, so the phone keyboard
   * opens with it. */
  function openComposer() {
    flushSync(() => {
      setNotice(null);
      onActiveChange(true);
    });
    input.current?.focus({ preventScroll: true });
  }

  /** Note (or Attach) on the island's colour tools. An unfinished draft keeps
   * its text and takes the chosen passage. */
  async function noteOnPassage() {
    if (!mobileAnnotation || !notes.ready) return;
    const selected = mobileAnnotation.captureTarget();
    if (!selected) return;
    const text = notes.composeDraft?.content ?? "";
    mobileAnnotation.close();
    if (notes.editingId) {
      await notes.pauseEdit();
      notes.change(text, selected);
      flushSync(() => onActiveChange(true));
      input.current?.focus({ preventScroll: true });
      return;
    }
    notes.change(text, selected);
    openComposer();
  }

  function deleteFromIsland(id: string) {
    mobileAnnotation?.close();
    void deleteEntry({ kind: "note", id }, (undo) => {
      const key = Date.now();
      setNotice({ key, label: "Note deleted", undo });
      // Called once the note is back: the Undo pill turns into a check.
      return () =>
        setNotice((current) =>
          current?.key === key
            ? { key: key + 1, label: "Note restored" }
            : current,
        );
    });
  }

  const editNote = notes.edit;
  const startEdit = useCallback(
    async (id: string) => {
      // Mobile must focus within the user event to open its keyboard. The
      // island composer is not mounted yet, so render it first.
      if (!desktop && !notebook) {
        flushSync(() => {
          mobileAnnotation?.close();
          setNotice(null);
          onActiveChange(true);
        });
      }
      if (!desktop) (notebook ? sidebarInput : input).current?.focus();
      if (!(await editNote(id)) || desktop) return;
      if (!embeddedNotebook) onActiveChange(true);
      (notebook ? sidebarInput : input).current?.focus();
    },
    [
      editNote,
      notebook,
      onActiveChange,
      desktop,
      embeddedNotebook,
      mobileAnnotation,
    ],
  );

  // By time, a sheet lists the newest first, under its field at the top;
  // the desktop lists the oldest first, above its field at the foot.
  const orderedEntries = useMemo(() => {
    // The phone stream builds its own rows. Only the sidebar and keyboard
    // dock need the full list of cards below.
    if (!desktop && !dockEntriesDrawn) return [];
    if (order === "time")
      return embedded ? [...shownEntries].reverse() : shownEntries;
    return [...shownEntries].sort(
      (a, b) =>
        a.chapterIndex - b.chapterIndex ||
        a.offset - b.offset ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id),
    );
  }, [desktop, dockEntriesDrawn, order, shownEntries, embedded]);
  const groupLabel = useCallback(
    (entry: (typeof notebookEntries)[number]) => {
      if (order === "chapter") return entry.location.chapter;
      const date = new Date(entry.createdAt);
      if (date.toDateString() === new Date().toDateString()) return "Today";
      return date.toLocaleDateString([], {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    },
    [order],
  );
  const entryById = useMemo(
    () => new Map(entries.map((entry) => [entry.id, entry])),
    [entries],
  );
  const captureCurrentTarget = useCallback(
    () => resolver.capture(pagination.spread),
    [resolver, pagination.spread],
  );
  const closeMobileNotebook = useCallback(() => {
    void flush().catch(() => {});
    setNotebook(false);
  }, [flush, setNotebook]);
  // The notebook opens where you are reading: at the current chapter in book
  // order, at the latest entry in time order. A new note comes into view.
  const previousList = useRef({ notebook: false, ids: new Set<string>() });
  const listOpen = (desktop && notebook) || (docked && composing);
  useLayoutEffect(() => {
    const previous = previousList.current;
    const container = listElement;
    const ids = new Set(entries.map((entry) => entry.id));
    previousList.current = { notebook: listOpen && !!container, ids };
    if (!listOpen || !container) return;
    const opened = !previous.notebook;
    const added = entries.find(
      (entry) =>
        !previous.ids.has(entry.id) && !restoredEntries.current.has(entry.id),
    );
    if (!opened && !added) return;
    const scroller = scrollerOf(container);
    const place = () => {
      if (!container.isConnected) return;
      if (order === "time") {
        scroller.scrollTo({
          top: embedded ? 0 : scroller.scrollHeight,
        });
        return;
      }
      // Under the sheet's bar, or the list's own padding.
      const padding = parseFloat(getComputedStyle(scroller).paddingTop);
      const offset = (element: HTMLElement) =>
        element.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      if (added && !opened) {
        const row = container.querySelector<HTMLElement>(
          `[data-note-id="${CSS.escape(added.id)}"]`,
        );
        if (!row) return;
        const top = offset(row);
        const hidden =
          top < scroller.scrollTop + padding ||
          top + row.offsetHeight > scroller.scrollTop + scroller.clientHeight;
        if (hidden) scroller.scrollTop = top - padding;
        return;
      }
      const chapter =
        orderedEntries.find(
          (entry) => entry.chapterIndex >= currentChapterIndex,
        )?.chapterIndex ?? orderedEntries.at(-1)?.chapterIndex;
      const heading = container.querySelector<HTMLElement>(
        `[data-notebook-group="${chapter}"]`,
      );
      // The first chapter opens at the top, so a pull down moves the sheet.
      const first = container.querySelector("[data-notebook-group]");
      scroller.scrollTop =
        heading && heading !== first ? offset(heading) - padding : 0;
    };
    place();
    // A sheet's body is placed again once it has its height and its bar's
    // padding, which settle after this commit.
    if (embedded) requestAnimationFrame(place);
  }, [
    entries,
    listOpen,
    listElement,
    restoredEntries,
    order,
    orderedEntries,
    currentChapterIndex,
    scrollerOf,
    embedded,
  ]);
  const marginEntries = entries.filter(
    (entry) =>
      entry.location.page >= location.page &&
      entry.location.page <= margin.location.page,
  );
  // One margin geometry for the editor, saved comments, and the count. It
  // stays in the page margin and never covers the text column.
  const marginColumn = marginPlacement(margin.width);
  const marginRail = marginColumn.kind === "rail";
  // A margin too narrow for the rail has no room for a composer beside the
  // text. A new note opens in the notebook instead, with its quote and draft.
  // The notebook then owns the note, so closing it returns to reading.
  useEffect(() => {
    if (!desktop || !open || notebook || marginRail) return;
    setNotebook(true);
    onActiveChange(false);
  }, [desktop, open, notebook, marginRail, setNotebook, onActiveChange]);
  const commentSurface =
    "rounded-xl border border-border/80 bg-background/95 p-3 text-sm shadow-sm";
  /** One note field for three surfaces: the phone's Notes Island, the
   * notebook (phone sheet or desktop sidebar), and the desktop margin. */
  function renderNoteInput(surface: "island" | "notebook" | "margin" | "dock") {
    const inNotebook = surface === "notebook";
    const inDock = surface === "dock";
    const island = surface === "island";
    const editingInComposer = !desktop && Boolean(notes.editingId);
    const sendButton = (
      <button
        aria-label={editingInComposer ? "Save changes" : "Save note"}
        aria-hidden={!hasDraftText}
        tabIndex={hasDraftText ? 0 : -1}
        disabled={
          !notes.ready || notes.saving || !hasDraftText || inlineEditing
        }
        onPointerDown={(event) => event.preventDefault()}
        // A tap on iOS is also a mouse press, and that press would take
        // the field's focus, and the keyboard, before the click.
        onMouseDown={inDock ? (event) => event.preventDefault() : undefined}
        onClick={() => send()}
        className={`${desktop || island ? "relative" : "absolute right-0 bottom-0"} ${island ? "mb-0.5" : ""} flex size-8 shrink-0 items-center justify-center rounded-full bg-primary before:absolute before:content-[''] before:-inset-1.5 text-primary-foreground transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transform-none ${hasDraftText ? "[transform:scale(1)] opacity-100 disabled:opacity-30" : "pointer-events-none [transform:scale(0.9)] opacity-0"}`}
      >
        {editingInComposer ? <Check size={20} /> : <ArrowUp size={20} />}
      </button>
    );
    const quoteRow = quote && (
      <div
        className={
          island
            ? "mx-2.5 mt-1.5 mb-1 flex items-start gap-2"
            : "mx-3 mt-1 flex items-center gap-2"
        }
        data-testid="note-quote"
      >
        <span
          className={`min-w-0 flex-1 border-l-[3px] py-1 pl-2 text-xs text-muted-foreground ${island ? "line-clamp-2" : "truncate"}`}
          style={{
            borderColor:
              quote.color === "invisible"
                ? "var(--muted-foreground)"
                : `var(--${quote.color}-secondary)`,
          }}
        >
          {quote.selectedText}
        </span>
        {!editingInComposer && (
          <button
            aria-label="Remove quote"
            onPointerDown={(event) => event.preventDefault()}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
            onClick={() => {
              if (target)
                notes.change(draft, {
                  kind: "page",
                  anchor: target.anchor,
                });
              onClearQuote();
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>
    );
    const field = (
      <NoteTextInput
        ref={inNotebook ? sidebarInput : input}
        {...(inDock ? dock.fieldProps : undefined)}
        autoFocus={desktop ? open && !inNotebook : island}
        aria-label={editingInComposer ? "Edit note" : "Write a note"}
        placeholder="Write a note…"
        value={draft}
        disabled={!notes.ready || inlineEditing}
        // Read-only, iOS puts the keyboard away and takes the focus: in the
        // dock the keyboard stays until the save says where to go.
        readOnly={notes.saving && !inDock}
        rows={1}
        onChange={(event) => {
          if (inDock && notes.saving) return;
          const nextTarget = target ?? resolver.capture(pagination.spread);
          if (nextTarget) notes.change(event.target.value, nextTarget);
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            void send();
          }
          if (event.key === "Escape") {
            if (notes.editingId) void notes.cancelEdit();
            else close();
          }
        }}
        className={`${desktop ? "min-h-8 text-sm" : "min-h-8 text-base"} ${island ? "px-2.5" : ""} min-w-0 flex-1 resize-none bg-transparent py-1 leading-6 outline-none placeholder:text-muted-foreground`}
      />
    );
    const error = notes.error && (island || inNotebook === notebook) && (
      <p role="alert" className="mx-3 mb-2 text-sm text-destructive">
        {notes.error}
      </p>
    );
    if (island)
      return (
        <div style={{ width: islandWidth }} className="p-1.5">
          {error}
          {editingInComposer && (
            <div
              data-note-edit-strip
              className="flex h-8 items-center justify-between gap-2 pr-1 pl-2.5 text-xs text-muted-foreground"
            >
              <span>Editing note</span>
              <button
                aria-label="Cancel editing"
                disabled={notes.saving}
                onPointerDown={(event) => event.preventDefault()}
                className="relative h-7 rounded-full px-2.5 hover:bg-secondary hover:text-foreground before:absolute before:content-[''] before:-inset-y-2"
                onClick={() => notes.cancelEdit()}
              >
                Cancel
              </button>
            </div>
          )}
          {quoteRow}
          <div data-note-input-surface className="flex items-end gap-1.5">
            {field}
            {sendButton}
          </div>
        </div>
      );
    // The dock's composer floats over the page, after Telegram's message
    // field: a glass capsule 40 px high that grows with the note, with the
    // button that swaps the keyboard and the notes inside its right end,
    // and a round button beside it. That button saves once there are
    // words; before, it puts the dock away.
    if (inDock) {
      const showsNotes = dock.mode === "panel";
      return (
        <>
          <div className="min-w-0 flex-1">
            {error}
            <div
              data-note-input-surface
              className="keyboard-dock-glass min-w-0 rounded-[20px] p-1"
            >
              {editingInComposer && (
                <div
                  data-note-edit-strip
                  className="flex h-7 items-center justify-between gap-2 pr-0.5 pl-3 text-xs text-muted-foreground"
                >
                  <span>Editing note</span>
                  <button
                    aria-label="Cancel editing"
                    disabled={notes.saving}
                    onPointerDown={(event) => event.preventDefault()}
                    className="relative h-6 rounded-full px-2.5 before:absolute before:-inset-y-2 before:content-[''] hover:bg-secondary hover:text-foreground"
                    onClick={() => notes.cancelEdit()}
                  >
                    Cancel
                  </button>
                </div>
              )}
              {quoteRow}
              <div className="relative flex items-end pr-9 pl-3">
                {field}
                <button
                  type="button"
                  aria-label={showsNotes ? "Show keyboard" : "Show notes"}
                  {...dock.toggleProps}
                  className="absolute right-0 bottom-0 grid size-8 place-items-center rounded-full text-muted-foreground outline-none transition-[scale,color] duration-150 ease-out before:absolute before:-inset-1 before:content-[''] focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-90"
                >
                  {showsNotes ? (
                    <Keyboard className="size-[21px]" strokeWidth={1.6} />
                  ) : (
                    <NotebookText className="size-[21px]" strokeWidth={1.6} />
                  )}
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label={
              hasDraftText
                ? editingInComposer
                  ? "Save changes"
                  : "Save note"
                : "Close note field"
            }
            disabled={
              hasDraftText && (!notes.ready || notes.saving || inlineEditing)
            }
            // A tap on iOS is also a mouse press, and that press would take
            // the field's focus, and the keyboard, before the click.
            onPointerDown={(event) => event.preventDefault()}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => (hasDraftText ? send() : close())}
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-full outline-none transition-[scale,background-color,color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-90 disabled:opacity-40",
              hasDraftText
                ? "bg-primary text-primary-foreground shadow-[0_6px_20px_-8px_color-mix(in_srgb,var(--foreground)_45%,transparent)]"
                : "keyboard-dock-glass text-muted-foreground",
            )}
          >
            {!hasDraftText ? (
              <ChevronDown className="size-[22px]" strokeWidth={1.8} />
            ) : editingInComposer ? (
              <Check size={20} />
            ) : (
              <ArrowUp size={20} />
            )}
          </button>
        </>
      );
    }
    return (
      <div>
        {error}
        {editingInComposer && (
          <div
            data-note-edit-strip
            className="relative z-0 mx-4 -mb-3 flex h-10 items-center justify-between gap-2 rounded-[2rem] border border-border/50 bg-background/90 px-3 pb-2 text-xs text-muted-foreground backdrop-blur-xl"
          >
            <span>Editing note</span>
            <button
              aria-label="Cancel editing"
              disabled={notes.saving}
              className="self-stretch px-1 hover:text-foreground"
              onClick={() => notes.cancelEdit()}
            >
              Cancel
            </button>
          </div>
        )}
        <div
          data-note-compose-row
          inert={inlineEditing}
          className={
            desktop
              ? `flex items-end ${inlineEditing ? "opacity-45" : ""}`
              : undefined
          }
        >
          <div
            data-note-input-surface
            className={`relative z-10 min-w-0 flex-1 border p-1 focus-within:ring-2 focus-within:ring-ring/60 ${
              desktop && inNotebook
                ? "rounded-(--sidebar-panel-field-radius) border-border/50 bg-secondary/35 focus-within:border-border"
                : `rounded-3xl border-border/80 bg-background/95 ${desktop ? "shadow-sm" : ""}`
            }`}
          >
            {quoteRow}
            {/* The phone sheet keeps an internal send slot. Desktop reserves space outside the field. */}
            <div
              className={`relative flex items-end gap-1 ${desktop ? "px-3" : "pr-10 pl-2"}`}
            >
              {field}
              {!desktop && sendButton}
            </div>
          </div>
          {desktop && (
            <div
              className={`mb-[5px] shrink-0 overflow-hidden ${hasDraftText ? "ml-2 w-8" : "w-0"}`}
            >
              {sendButton}
            </div>
          )}
        </div>
      </div>
    );
  }
  const NotebookCard = desktop ? DesktopNotebookNote : NotebookNote;
  const notebookPanel = useMemo(
    () => (
      <section
        aria-label="Book notebook"
        // In a detent sheet the entries flow in the sheet, which scrolls
        // them once it is at full height.
        className={
          embedded && !dockPanel
            ? "flex flex-col"
            : "flex min-h-0 flex-1 flex-col overflow-hidden"
        }
      >
        {/* A sheet has no title row, and its filters and entries show what
            it holds: there the line is for a screen reader. */}
        <header
          className={embedded ? "sr-only" : "flex items-center gap-3 px-4 py-2"}
        >
          <h2 className="flex flex-1 items-center gap-2 text-sm font-medium">
            <span className={embedded ? "sr-only" : undefined}>Notebook</span>{" "}
            <span className="font-numeric text-[13px] font-normal text-muted-foreground tabular-nums">
              {filtering
                ? `${shownEntries.length} of ${notebookEntries.length}`
                : embedded
                  ? holdings(notebookEntries)
                  : notebookEntries.length}
            </span>
          </h2>
          {/* In a sheet the order waits in the sheet's bar, by the field. */}
          {!embedded && (
            <NotebookOrderMenu
              order={order}
              onChange={changeOrder}
              className="size-8"
            />
          )}
        </header>
        {/* A sheet pins them in its bar, under the field. */}
        {!embedded && notebookEntries.length > 0 && (
          <NotebookFilters
            kind={kindFilter}
            colors={colorFilter}
            onKindChange={changeKindFilter}
            onColorsChange={changeColorFilter}
          />
        )}
        <div
          ref={listRef}
          className={
            dockPanel
              ? // The dock's panel has its own height: the entries scroll in it.
                "relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+1rem)]"
              : embedded
                ? "relative px-4 pt-2 pb-4"
                : `relative min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain p-4 ${desktop ? "flex-1" : ""}`
          }
          style={
            dockPanel
              ? undefined
              : {
                  minHeight:
                    !desktop && filterHeight
                      ? filterHeight
                      : "min(9rem, 24dvh)",
                }
          }
        >
          {notebookEntries.length > 0 && !shownEntries.length && (
            <div className="absolute inset-x-4 top-4 px-4 py-10 text-center">
              <p className="font-serif text-lg text-muted-foreground">
                Nothing matches these filters.
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilterHeight(null);
                  setKindFilter("all");
                  setColorFilter([]);
                }}
                className="mt-3 h-8 rounded-full px-3 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                Show everything
              </button>
            </div>
          )}
          {!notebookEntries.length && (
            <motion.p
              initial={desktop ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ ...MOTION.enter, delay: reduceMotion ? 0 : 0.16 }}
              className="absolute inset-x-4 top-4 px-4 py-10 text-center font-serif text-lg text-muted-foreground"
            >
              Write your first note {embedded ? "above" : "below"}. Your
              thoughts and saved quotes will appear here.
            </motion.p>
          )}
          <AnimatePresence key={order} initial={false}>
            {orderedEntries.flatMap((entry, index) => [
              ...(index === 0 ||
              groupLabel(orderedEntries[index - 1]) !== groupLabel(entry)
                ? [
                    <motion.div
                      key={`heading:${order}:${order === "chapter" ? entry.chapterIndex : new Date(entry.createdAt).toDateString()}`}
                      initial={
                        restoredEntries.current.has(entry.id)
                          ? { height: reduceMotion ? "auto" : 0, opacity: 0 }
                          : false
                      }
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{
                        height: reduceMotion ? "auto" : 0,
                        opacity: 0,
                        transition: {
                          height: {
                            duration: reduceMotion ? 0 : 0.18,
                            delay: reduceMotion ? 0 : 0.16,
                          },
                          opacity: { duration: 0.16 },
                        },
                      }}
                      transition={{
                        duration: reduceMotion ? 0 : 0.18,
                        ease: MOTION.enter.ease,
                      }}
                      data-notebook-group={
                        order === "chapter" ? entry.chapterIndex : undefined
                      }
                      className="overflow-hidden"
                    >
                      <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">
                        {groupLabel(entry)}
                      </h3>
                    </motion.div>,
                  ]
                : []),
              <motion.div
                key={entry.id}
                data-note-id={entry.id}
                initial={
                  restoredEntries.current.has(entry.id)
                    ? { height: reduceMotion ? "auto" : 0, opacity: 0 }
                    : false
                }
                animate={{ height: "auto", opacity: 1 }}
                exit={{
                  height: reduceMotion ? "auto" : 0,
                  opacity: 0,
                  transition: {
                    height: {
                      duration: reduceMotion ? 0 : 0.18,
                      delay: reduceMotion ? 0 : 0.16,
                      ease: MOTION.enter.ease,
                    },
                    opacity: { duration: 0.16 },
                  },
                }}
                transition={{
                  duration: reduceMotion ? 0 : 0.18,
                  ease: MOTION.enter.ease,
                }}
                className="flow-root overflow-hidden"
              >
                {entry.highlight ? (
                  <NotebookCard
                    kind="highlight"
                    text={entry.highlight.selectedText}
                    dimmed={inlineEditing}
                    disabled={!notes.ready}
                    canEdit={false}
                    editing={false}
                    onEdit={() => {}}
                    onDelete={() =>
                      deleteEntry({ kind: "highlight", id: entry.id })
                    }
                  >
                    <HighlightBody
                      text={entry.highlight.selectedText}
                      color={entry.highlight.color}
                      location={`${order === "time" ? `${entry.location.chapter} · ` : ""}${
                        entry.location.page
                          ? `p. ${entry.location.page}`
                          : "Location unavailable"
                      }`}
                      createdAt={entry.createdAt}
                      onSelect={() => {
                        onVisitHighlight(entry.highlight!);
                        close();
                      }}
                    />
                  </NotebookCard>
                ) : (
                  <NotebookCard
                    kind="note"
                    text={entry.text}
                    dimmed={inlineEditing && notes.editingId !== entry.id}
                    disabled={!notes.ready || notes.saving}
                    canEdit={entry.kind === "note"}
                    editing={notes.editingId === entry.id}
                    onEdit={() => void startEdit(entry.id)}
                    onDelete={() => deleteEntry({ kind: "note", id: entry.id })}
                  >
                    {entry.quote && (
                      <blockquote
                        className="mb-2 whitespace-pre-wrap break-words border-l-[3px] pl-2 text-xs leading-relaxed text-muted-foreground"
                        style={{
                          borderColor:
                            entry.quote.color === "invisible"
                              ? "var(--muted-foreground)"
                              : `var(--${entry.quote.color}-secondary)`,
                        }}
                      >
                        {entry.quote.selectedText}
                      </blockquote>
                    )}
                    {!entry.quote &&
                      entry.replyToNoteId &&
                      (() => {
                        const parent = entryById.get(entry.replyToNoteId);
                        const deleted = !parent;
                        const preview =
                          parent?.text ?? entry.replyPreview ?? "";
                        const replyPage =
                          parent?.location.page || entry.replyToPage || null;
                        return (
                          <button
                            type="button"
                            disabled={deleted}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (deleted) return;
                              const row =
                                list.current?.querySelector<HTMLElement>(
                                  `[data-note-id="${CSS.escape(entry.replyToNoteId!)}"]`,
                                );
                              row?.scrollIntoView({
                                block: "center",
                                behavior: reduceMotion ? "auto" : "smooth",
                              });
                            }}
                            className={cn(
                              "mb-2 flex w-full items-center gap-2 rounded-lg bg-foreground/[0.045] px-2.5 py-1.5 text-left text-xs",
                              deleted
                                ? "cursor-default opacity-75"
                                : "hover:bg-foreground/[0.08]",
                            )}
                          >
                            <span
                              aria-hidden
                              className="h-5 w-[2px] shrink-0 rounded-full bg-foreground/35"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                                <CornerUpLeft className="size-2.5 shrink-0" />
                                <span>
                                  {deleted
                                    ? "Deleted note"
                                    : replyPage
                                      ? `Note · p. ${replyPage}`
                                      : "Note"}
                                </span>
                              </span>
                              <span className="block truncate text-foreground/80">
                                {preview}
                              </span>
                            </span>
                          </button>
                        );
                      })()}
                    <NotebookNoteBody
                      content={entry.text}
                      edit={
                        desktop && notes.editingId === entry.id
                          ? {
                              value: notes.draft?.content ?? "",
                              saving: notes.saving,
                              onChange: (value) => {
                                if (notes.draft)
                                  notes.change(value, notes.draft.target);
                              },
                              onSave: notes.send,
                              onCancel: () => {
                                void notes.cancelEdit();
                              },
                            }
                          : undefined
                      }
                    >
                      <div className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
                        <button
                          disabled={!entry.location.page}
                          className="min-w-0 truncate text-left hover:text-foreground"
                          onClick={() => {
                            onVisit(entry.location.page);
                            close();
                          }}
                        >
                          {order === "time"
                            ? `${entry.location.chapter} · `
                            : ""}
                          {entry.location.page
                            ? `p. ${entry.location.page}`
                            : "Location unavailable"}
                        </button>
                        <time
                          dateTime={new Date(entry.createdAt).toISOString()}
                          title={new Date(entry.createdAt).toLocaleString()}
                          className="shrink-0"
                        >
                          {new Date(entry.createdAt).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                      </div>
                    </NotebookNoteBody>
                  </NotebookCard>
                )}
              </motion.div>,
            ])}
          </AnimatePresence>
        </div>
      </section>
    ),
    [
      notebookEntries,
      shownEntries,
      filtering,
      kindFilter,
      colorFilter,
      filterHeight,
      changeKindFilter,
      changeColorFilter,
      listRef,
      onVisitHighlight,
      restoredEntries,
      orderedEntries,
      startEdit,
      deleteEntry,
      notes,
      inlineEditing,
      NotebookCard,
      order,
      desktop,
      embedded,
      dockPanel,
      close,
      onVisit,
      reduceMotion,
      groupLabel,
      changeOrder,
      entryById,
    ],
  );
  return (
    <>
      {children(
        desktop ? (
          <div className="flex h-full min-h-0 flex-col">
            {notebookPanel}
            <div className="shrink-0 p-(--sidebar-panel-content-inset)">
              {renderNoteInput("notebook")}
            </div>
          </div>
        ) : null,
      )}
      {!desktop && (
        <MobileStreamNotebook
          open={notebook}
          onClose={closeMobileNotebook}
          entries={notebookEntries}
          currentPage={location.page}
          currentChapterIndex={currentChapterIndex}
          draft={draft}
          composeDraft={notes.composeDraft?.content ?? ""}
          target={target}
          editingId={notes.editingId}
          ready={notes.ready}
          saving={notes.saving}
          error={notes.error}
          restoredEntries={restoredEntries}
          captureCurrentTarget={captureCurrentTarget}
          onDraftChange={notes.change}
          onStartEdit={notes.edit}
          onCancelEdit={notes.cancelEdit}
          onSend={notes.send}
          onDelete={deleteEntry}
          onVisit={onVisit}
          onVisitHighlight={onVisitHighlight}
          onClearQuote={onClearQuote}
        />
      )}
      {docked && (
        <KeyboardDock
          dock={dock}
          label="Jot a note"
          bar={
            // Telegram's measures: 8 px from the edges and from the tray
            // below, 6 px between the field and its button.
            <div className="flex items-end gap-1.5 p-2">
              {renderNoteInput("dock")}
            </div>
          }
          panel={
            // The Notebook's sheet has the entries while it is open.
            dockEntriesDrawn &&
            !embeddedNotebook && (
              <>
                {notebookEntries.length > 0 && (
                  <NotebookFilters
                    kind={kindFilter}
                    colors={colorFilter}
                    onKindChange={changeKindFilter}
                    onColorsChange={changeColorFilter}
                    className="shrink-0 pt-3 pb-1"
                  />
                )}
                {notebookPanel}
              </>
            )
          }
        />
      )}
      {margin.enabled && !notebook && (
        <aside
          ref={marginAsideRef}
          aria-label="Page margin notes"
          className="fixed z-40 max-h-[calc(100dvh-6rem)] overflow-y-auto"
          style={{
            left: marginColumn.left,
            width: marginColumn.width,
            top: marginFollow
              ? (marginEntries[0]?.top ?? commentPosition.top)
              : Math.max(
                  80,
                  Math.min(
                    marginEntries[0]?.top ?? commentPosition.top,
                    window.innerHeight - 220,
                  ),
                ),
          }}
        >
          {marginRail
            ? marginEntries.map((entry, index) => (
                <article
                  key={entry.id}
                  data-margin-note
                  style={{ marginTop: index === 0 ? 0 : 8 }}
                  className={commentSurface}
                >
                  {entry.quote && (
                    <blockquote
                      className="mb-2 truncate border-l-[3px] pl-2 text-xs text-muted-foreground"
                      style={{
                        borderColor:
                          entry.quote.color === "invisible"
                            ? "var(--muted-foreground)"
                            : `var(--${entry.quote.color}-secondary)`,
                      }}
                    >
                      {entry.quote.selectedText}
                    </blockquote>
                  )}
                  <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words leading-6">
                    {entry.text}
                  </p>
                </article>
              ))
            : marginEntries.length > 0 && (
                <button
                  aria-label="Read margin notes"
                  aria-description={`${marginEntries.length} ${marginEntries.length === 1 ? "note" : "notes"} on these pages`}
                  title="Read margin notes"
                  onClick={() => setNotebook(true)}
                  className="mx-auto flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <NotebookCountIcon count={marginEntries.length} />
                </button>
              )}
          {desktop && open && marginRail && (
            <div
              ref={composer}
              data-note-composer
              className={marginEntries.length ? "mt-2" : ""}
            >
              {renderNoteInput("margin")}
            </div>
          )}
        </aside>
      )}
      {!desktop && (
        <AnimatePresence
          onExitComplete={() => {
            if (islandState === "none") onMobileComposerPresenceChange(false);
          }}
        >
          {islandState !== "none" && (
            <motion.div
              ref={composer}
              key={`island-${islandDock}`}
              data-notes-island={islandState}
              data-notes-island-dock={islandDock}
              data-note-composer={islandState === "compose" ? "" : undefined}
              initial={{
                opacity: 0,
                transform: reduceMotion
                  ? "none"
                  : `translateY(${islandDock === "top" ? -16 : 16}px)`,
              }}
              animate={{ opacity: 1, transform: "none" }}
              exit={{
                opacity: 0,
                transform: reduceMotion
                  ? "none"
                  : `translateY(${islandDock === "top" ? -12 : 12}px)`,
                transition: MOTION.exit,
              }}
              transition={MOTION.enter}
              className={cn(
                "pointer-events-none fixed inset-x-0 z-40 flex justify-center",
                islandDock === "top" ? "top-0" : "bottom-0",
              )}
            >
              <div
                className="flex justify-center"
                style={
                  islandDock === "top"
                    ? { paddingTop: "max(env(safe-area-inset-top), 14px)" }
                    : {
                        paddingBottom: keyboardOpen
                          ? 8
                          : "max(env(safe-area-inset-bottom), 14px)",
                      }
                }
              >
                <IslandSurface
                  layerKey={islandState}
                  // A deleted note dissolves into its Undo.
                  exit={
                    islandState === "notice" && notice?.undo
                      ? "dissolve"
                      : "fade"
                  }
                  radius={
                    islandState === "tools"
                      ? 26
                      : islandState === "notice"
                        ? 22
                        : 24
                  }
                >
                  {islandState === "tools" && mobileAnnotation && (
                    <IslandTools
                      tools={mobileAnnotation.tools}
                      copyText={mobileAnnotation.copyText}
                      actionLabel={composeHasText ? "Attach" : "Note"}
                      onNote={() => void noteOnPassage()}
                    />
                  )}
                  {islandState === "note" &&
                    annotationNote &&
                    mobileAnnotation && (
                      <IslandNote
                        width={islandWidth}
                        text={annotationNote.content}
                        meta={noteMeta(
                          entries.find(
                            (entry) => entry.id === annotationNote.id,
                          )?.location.page ?? 0,
                          annotationNote.createdAt,
                        )}
                        copyText={mobileAnnotation.copyText}
                        onEdit={() => void startEdit(annotationNote.id)}
                        onDelete={() => deleteFromIsland(annotationNote.id)}
                        onShowTools={() => setToolsRequested(true)}
                        onClose={() => mobileAnnotation?.close()}
                      />
                    )}
                  {islandState === "compose" && renderNoteInput("island")}
                  {islandState === "notice" && notice && (
                    <IslandNotice
                      key={notice.key}
                      notice={notice}
                      onUndo={() => notice.undo?.()}
                    />
                  )}
                </IslandSurface>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </>
  );
}

/** The sheet mounts in a portal after its parent. Size the actual input at its
 * own mount, and keep its ref separate from the composer that is still exiting.
 */
function NoteTextInput({
  ref,
  value,
  ...props
}: ComponentProps<"textarea"> & {
  ref: RefObject<HTMLTextAreaElement | null>;
}) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 144)}px`;
  }, [ref, value]);
  return <textarea {...props} ref={ref} value={value} />;
}

/** "p. 12 · Today" for a note shown on the island. */
function noteMeta(page: number, createdAt: number) {
  const date = new Date(createdAt);
  const day =
    date.toDateString() === new Date().toDateString()
      ? "Today"
      : date.toLocaleDateString([], { month: "short", day: "numeric" });
  return page ? `p. ${page} · ${day}` : day;
}
