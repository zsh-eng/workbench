import { useReadingStatus } from "@/hooks/use-reading-status";
import { BookHistory } from "@/features/reading-history/BookHistory";
import { useBookReadingHistory } from "@/features/reading-history/use-book-reading-history";
import { useMemo, useState, type ReactNode, type RefObject } from "react";
import type { Book, TOCItem } from "@/lib/db";
import type { ReaderSettings } from "@/types/reader.types";
import { ReaderContentsPanel } from "./ReaderContentsPanel";
import { ReaderBookActionsSheet } from "./ReaderBookActionsSheet";
import {
  ReaderSettingsPanel,
  type ReaderSettingsPanelTab,
} from "./ReaderSettingsPanel";
import { ReaderDetentSheets } from "./ReaderDetentSheets";
import { ReaderControlMenu } from "./ReaderControlMenu";
import { ReaderToolsSidebar } from "./ReaderToolsSidebar";
import type { ChapterEntry, ReaderSheetId } from "./types";

interface ReaderSheetHostProps {
  isMobile: boolean;
  activeSheet: ReaderSheetId | null;
  onOpenSheet: (sheet: ReaderSheetId) => void;
  onCloseSheet: () => void;
  book: Book;
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  toc: TOCItem[];
  chapterEntries: ChapterEntry[];
  chapterStartPages: (number | null)[];
  currentChapterHref: string;
  onNavigateToHref: (href: string) => boolean;
  notesPanel?: ReactNode;
  /** The phone Notebook is a keyboard dock, drawn by ReaderNotes. */
  notesDocked?: boolean;
  /** Book search, for the sidebar or a phone sheet page. */
  searchPanel?: ReactNode;
  /** Pages or Scroll (Debug mode), for Appearance's Page tab. */
  layoutControl?: ReactNode;
  /** Highlights, for Appearance's Paper tab. */
  paperControl?: ReactNode;
  onCopyDebugDump?: () => void;
  /** The leading page and the book's pages, once every chapter is counted. */
  pages: { current: number; total: number } | null;
  /** The desktop header control that opens the tools sidebar. */
  toolsTriggerRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Coordinates the reader's peer-level overlays.
 *
 * Mobile pages open as detent sheets that stack over Reader tools. Desktop
 * tools share one right-side workspace so contents and appearance stay
 * beside the book.
 */
export function ReaderSheetHost({
  isMobile,
  activeSheet,
  onOpenSheet,
  onCloseSheet,
  book,
  settings,
  onUpdateSettings,
  toc,
  chapterEntries,
  chapterStartPages,
  currentChapterHref,
  onNavigateToHref,
  onCopyDebugDump,
  notesPanel,
  notesDocked,
  searchPanel,
  layoutControl,
  paperControl,
  pages,
  toolsTriggerRef,
}: ReaderSheetHostProps) {
  const [settingsTab, setSettingsTab] =
    useState<ReaderSettingsPanelTab>("type");
  const { status } = useReadingStatus(book.id);
  const chapterTitles = useMemo(
    () => chapterEntries.map((entry) => entry.title),
    [chapterEntries],
  );
  // Read when the tools open, or the History panel on a wider window.
  const history = useBookReadingHistory({
    bookId: book.id,
    addedAt: book.dateAdded,
    chapterTitles,
    chapterStartPages,
    pages,
    enabled: isMobile ? activeSheet !== null : activeSheet === "history",
  });
  const historyPanel = history && <BookHistory history={history} />;
  if (!isMobile) {
    return (
      <ReaderToolsSidebar
        activeSheet={activeSheet}
        onOpenPanel={onOpenSheet}
        onClose={onCloseSheet}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        toc={toc}
        chapterEntries={chapterEntries}
        chapterStartPages={chapterStartPages}
        currentChapterHref={currentChapterHref}
        onNavigateToHref={onNavigateToHref}
        notesPanel={notesPanel}
        searchPanel={searchPanel}
        historyPanel={historyPanel}
        layoutControl={layoutControl}
        paperControl={paperControl}
        onCopyDebugDump={onCopyDebugDump}
        triggerRef={toolsTriggerRef}
      />
    );
  }

  const renderPage = (page: ReaderSheetId) => (
    <>
      {page === "tools" && (
        <ReaderControlMenu
          book={book}
          status={status}
          chapterTitle={
            chapterEntries.find((entry) => entry.href === currentChapterHref)
              ?.title
          }
          pages={pages}
          chapterStartPages={chapterStartPages}
          fontFamily={settings.fontFamily}
          fontSize={settings.fontSize}
          onOpenContents={() => onOpenSheet("contents")}
          onOpenBookActions={() => onOpenSheet("book-actions")}
          onOpenSettings={() => onOpenSheet("settings")}
          onOpenNotes={() => onOpenSheet("notes")}
          onOpenSearch={searchPanel ? () => onOpenSheet("search") : undefined}
          onCopyDebugDump={onCopyDebugDump}
          // A book not read yet has no card.
          history={history?.days.length ? history : undefined}
          onOpenHistory={() => onOpenSheet("history")}
        />
      )}
      {page === "book-actions" && (
        <ReaderBookActionsSheet
          embedded
          isOpen
          onClose={onCloseSheet}
          onBack={() => onOpenSheet("tools")}
          book={book}
        />
      )}
      {page === "contents" && (
        <ReaderContentsPanel
          isOpen
          toc={toc}
          chapterEntries={chapterEntries}
          chapterStartPages={chapterStartPages}
          currentChapterHref={currentChapterHref}
          onNavigateToHref={onNavigateToHref}
          className="min-h-0 flex-1"
        />
      )}
      {page === "settings" && (
        <ReaderSettingsPanel
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          activeTab={settingsTab}
          onActiveTabChange={setSettingsTab}
          layoutControl={layoutControl}
          paperControl={paperControl}
          // A detent sheet fits the tab.
          className="mt-0 h-auto"
        />
      )}
      {page === "notes" && notesPanel}
      {page === "search" && searchPanel}
      {page === "history" && historyPanel}
    </>
  );

  return (
    <ReaderDetentSheets
      activeSheet={activeSheet}
      onOpenSheet={onOpenSheet}
      onCloseSheet={onCloseSheet}
      renderPage={renderPage}
      notesDocked={notesDocked}
    />
  );
}
