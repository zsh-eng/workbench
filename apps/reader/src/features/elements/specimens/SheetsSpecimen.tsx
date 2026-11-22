import {
  BookStatusPanel,
  READING_STATUS_LABELS,
} from "@/components/BookStatusSheet";
import { SheetBar } from "@/components/ui/detent-sheet";
import {
  NotebookFilters,
  type NotebookKindFilter,
} from "@/features/reader/NotebookFilters";
import { NotebookNote } from "@/features/reader/NotebookNote";
import { ReaderContentsPanel } from "@/features/reader/ReaderContentsPanel";
import { ReaderControlMenu } from "@/features/reader/ReaderControlMenu";
import { ReaderDetentSheets } from "@/features/reader/ReaderDetentSheets";
import { ReaderHeader } from "@/features/reader/ReaderHeader";
import {
  ReaderSettingsPanel,
  type ReaderSettingsPanelTab,
} from "@/features/reader/ReaderSettingsPanel";
import type { ReaderSheetId } from "@/features/reader/types";
import type { Book, ReadingStatus } from "@/lib/db";
import type { HighlightColor } from "@/lib/highlight-constants";
import { getReadingFont } from "@/lib/reading-fonts";
import type { ReaderSettings } from "@/types/reader.types";
import type { Beat } from "@workbench/elements";
import { useFrameTime } from "@workbench/elements/frames";
import { ArrowUpDown, PenLine } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { toast } from "@/lib/toast";
import {
  SAMPLE_CHAPTER_ENTRIES,
  SAMPLE_CHAPTER_START_PAGES,
  SAMPLE_HIGHLIGHTS,
  SAMPLE_TOC,
} from "./sample-book-fixture";
import { SAMPLE_BOOK_TITLE, SamplePage } from "./SamplePage";

export const SHEET_STATES = [
  { id: "tools", label: "Reader tools" },
  { id: "contents", label: "Contents" },
  { id: "settings", label: "Appearance" },
  { id: "book-actions", label: "Reading status" },
  { id: "notes", label: "Notebook" },
] as const;

/**
 * The Elements page can drive the open detent sheet through its range: from
 * a peek, through its first detent, to full height. Swipe animations follow
 * the sheet's position, so the dimming and the lower sheet's step back move
 * with it.
 */
/** The book that heads Reader tools here: no cover, so its title is set in type. */
const SAMPLE_BOOK: Book = {
  id: "sample",
  sourceFileId: "sample" as Book["sourceFileId"],
  title: SAMPLE_BOOK_TITLE,
  author: "Lewis Carroll",
  fileSize: 0,
  dateAdded: 0,
  metadata: {},
  manifest: [],
  spine: [],
  toc: [],
  cover: null,
};

export const SHEET_TIMELINE = {
  duration: 3,
  beats: [
    { at: 0, label: "Peek" },
    { at: 1.5, label: "First detent" },
    { at: 3, label: "Full height" },
  ] satisfies Beat[],
};
const PEEK_SHARE = 0.12;

const SAMPLE_SETTINGS: ReaderSettings = {
  fontSize: 17,
  lineHeight: 1.6,
  fontFamily: "lora",
  theme: "light",
  dayTheme: "light",
  nightTheme: "dark",
  textAlign: "left",
  contentWidth: "narrow",
  publisherBookStylingEnabled: false,
  matchPublisherBodyTextSize: false,
  pageAnimationsEnabled: true,
  showPageNumbers: true,
  showRunningTitles: true,
};

/** Time for a sheet to close, then for the tools to settle before a page. */
const CLOSE_MS = 350;
const STACK_MS = 900;

/**
 * The phone Reader's sheets on a still page, with the real panels on a
 * sample book. Each choice opens Reader tools, then the page, as a reader
 * would. Settings change the sample page; nothing is saved.
 */
export function SheetsSpecimen({
  state,
  nonce,
}: {
  state: string;
  nonce: number;
}) {
  const [active, setActive] = useState<ReaderSheetId | null>(null);
  const [settings, setSettings] = useState(SAMPLE_SETTINGS);
  const [settingsTab, setSettingsTab] =
    useState<ReaderSettingsPanelTab>("type");
  const [status, setStatus] = useState<ReadingStatus | null>("reading");
  const [chapterHref, setChapterHref] = useState(
    SAMPLE_CHAPTER_ENTRIES[1].href,
  );

  useEffect(() => {
    setActive(null);
    const page = state as ReaderSheetId;
    const timers = [window.setTimeout(() => setActive("tools"), CLOSE_MS)];
    if (page !== "tools")
      timers.push(
        window.setTimeout(() => setActive(page), CLOSE_MS + STACK_MS),
      );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [state, nonce]);

  useDrivenSheet(active);

  const update = (next: Partial<ReaderSettings>) =>
    setSettings((value) => ({ ...value, ...next }));

  const renderPage = (page: ReaderSheetId) => {
    switch (page) {
      case "tools":
        return (
          <ReaderControlMenu
            book={SAMPLE_BOOK}
            status={status}
            chapterTitle={
              SAMPLE_CHAPTER_ENTRIES.find((entry) => entry.href === chapterHref)
                ?.title
            }
            pages={{ current: 27, total: 98 }}
            chapterStartPages={SAMPLE_CHAPTER_START_PAGES}
            fontFamily={settings.fontFamily}
            fontSize={settings.fontSize}
            onOpenContents={() => setActive("contents")}
            onOpenBookActions={() => setActive("book-actions")}
            onOpenSettings={() => setActive("settings")}
            onOpenNotes={() => setActive("notes")}
          />
        );
      case "contents":
        return (
          <ReaderContentsPanel
            isOpen={active === "contents"}
            toc={SAMPLE_TOC}
            chapterEntries={SAMPLE_CHAPTER_ENTRIES}
            chapterStartPages={SAMPLE_CHAPTER_START_PAGES}
            currentChapterHref={chapterHref}
            onNavigateToHref={(href) => {
              setChapterHref(href);
              setActive(null);
              return true;
            }}
            className="min-h-0 flex-1"
          />
        );
      case "settings":
        return (
          <ReaderSettingsPanel
            settings={settings}
            onUpdateSettings={update}
            activeTab={settingsTab}
            onActiveTabChange={setSettingsTab}
            className="mt-0 h-auto"
          />
        );
      case "book-actions":
        return (
          <BookStatusPanel
            bookTitle={SAMPLE_BOOK_TITLE}
            bookAuthor="Lewis Carroll"
            coverUrl={undefined}
            status={status}
            isUpdating={false}
            onSelectStatus={(next) => {
              setStatus(next);
              toast.success(`Marked as ${READING_STATUS_LABELS[next]}`);
            }}
            onRemove={() => false}
            onOpenChange={(open) => {
              if (!open) setActive(null);
            }}
          />
        );
      case "notes":
        return <SampleNotebook />;
    }
  };

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage
        typography={{
          fontSize: settings.fontSize,
          lineHeight: settings.lineHeight,
          fontFamily: getReadingFont(settings.fontFamily).stack,
        }}
      />
      <ReaderHeader
        chromeVisible
        bookTitle={SAMPLE_BOOK_TITLE}
        isMobile
        onBackToLibrary={() => {}}
        isMenuOpen={active !== null}
        onOpenMenu={() => setActive("tools")}
      />
      <ReaderDetentSheets
        activeSheet={active}
        onOpenSheet={setActive}
        onCloseSheet={() => setActive(null)}
        renderPage={renderPage}
      />
    </div>
  );
}

/**
 * Holds the top sheet at the page's timeline. Snapping waits while the page
 * drives it, then the sheet settles on the nearest detent.
 */
function useDrivenSheet(page: ReaderSheetId | null) {
  const time = useFrameTime();
  useLayoutEffect(() => {
    const scrollers = document.querySelectorAll<HTMLElement>(
      ".reader-sheet-overlay [data-sheet-scroll]",
    );
    const scroller = scrollers[scrollers.length - 1];
    const sheet = scroller?.querySelector<HTMLElement>(".reader-sheet");
    if (!page || !scroller || !sheet) return;
    if (time === null) {
      scroller.style.scrollSnapType = "y mandatory";
      return;
    }
    scroller.style.scrollSnapType = "none";
    const height =
      sheet.getBoundingClientRect().height -
      parseFloat(getComputedStyle(sheet).paddingBottom);
    // React Aria marks the first detent inside the sheet, as far down from
    // its top edge as the detent shows.
    const marker = sheet.querySelector<HTMLElement>("[data-sheet-initial]");
    const detent = marker ? Math.min(marker.offsetTop, height) : height;
    const progress = Math.min(1, Math.max(0, time / SHEET_TIMELINE.duration));
    const lerp = (from: number, to: number, t: number) =>
      from + (to - from) * t;
    const visible =
      progress <= 0.5
        ? lerp(PEEK_SHARE * height, detent, progress / 0.5)
        : lerp(detent, height, (progress - 0.5) / 0.5);
    scroller.scrollTop = innerHeight - height + visible;
  }, [page, time]);
}

/**
 * A long Notebook on sample highlights, for scrolling at each detent. The
 * field and the order sit in the sheet's bar, beside Back; the filters and
 * the entries scroll under them.
 */
function SampleNotebook() {
  const [kind, setKind] = useState<NotebookKindFilter>("all");
  const [colors, setColors] = useState<HighlightColor[]>([]);
  return (
    <div className="flex flex-col pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <SheetBar
        below={
          <NotebookFilters
            kind={kind}
            colors={colors}
            onKindChange={setKind}
            onColorsChange={setColors}
            className="pb-0"
          />
        }
      >
        <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full bg-foreground/[0.05] px-3.5 text-muted-foreground">
          <PenLine className="size-4 shrink-0" aria-hidden="true" />
          <input
            aria-label="Write a note"
            placeholder="Write a note…"
            className="min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
        <button
          type="button"
          aria-label="Notebook order"
          className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/[0.05]"
        >
          <ArrowUpDown className="size-4" aria-hidden="true" />
        </button>
      </SheetBar>
      <div className="flex flex-col gap-3 px-4 pt-2">
        {[...SAMPLE_HIGHLIGHTS, ...SAMPLE_HIGHLIGHTS].map(
          (highlight, index) => (
            <NotebookNote
              key={`${highlight.id}-${index}`}
              kind="highlight"
              text={highlight.text}
              canEdit={false}
              disabled={false}
              editing={false}
              onEdit={() => {}}
              onDelete={async () => false}
            >
              <div className="rounded-[1.25rem] border border-border/60 bg-secondary/25 px-4 py-3">
                <p className="font-serif text-[15px] leading-relaxed text-foreground">
                  {highlight.text}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {highlight.chapter}
                </p>
              </div>
            </NotebookNote>
          ),
        )}
      </div>
    </div>
  );
}
