import { BookActionsMenu } from "@/features/reader/ReaderBookActions";
import type { ReadingStatus } from "@/lib/db";
import { SURFACE_TITLE_TYPE } from "@/components/type-voices";
import { NotebookFilters, type NotebookKindFilter } from "@/features/reader/NotebookFilters";
import { HighlightBody, NotebookNote } from "@/features/reader/NotebookNote";
import { ReaderContentsPanel } from "@/features/reader/ReaderContentsPanel";
import { ReaderControlMenu } from "@/features/reader/ReaderControlMenu";
import {
  ReaderSettingsPanel,
  type ReaderSettingsPanelTab,
} from "@/features/reader/ReaderSettingsPanel";
import type { HighlightColor } from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";
import type { ReaderSettings } from "@/types/reader.types";
import "@workbench/elements/detent-sheet.css";
import { useState, type CSSProperties, type ReactNode } from "react";
import {
  SAMPLE_SETTINGS,
  WALDEN,
  WALDEN_BOOK,
  WALDEN_CHAPTERS,
  WALDEN_HIGHLIGHTS,
  WALDEN_PAGES,
  WALDEN_READING,
  WALDEN_START_PAGES,
  WALDEN_TOC,
} from "./sample";

/** The Reader's sheets, by the names Reader tools gives them. */
export type SheetPage = "book" | "contents" | "settings" | "notes";

export const SHEET_PAGES: { id: SheetPage; label: string }[] = [
  { id: "book", label: "Book" },
  { id: "settings", label: "Appearance" },
  { id: "contents", label: "Contents" },
  { id: "notes", label: "Notebook" },
];

/**
 * A sheet's surface as the detent sheet draws it, still: its handle, and
 * for Appearance its title row. Contents and the Notebook are bare, and
 * Reader tools has the book where its title would be, as in the Reader.
 */
export function SheetSurface({
  page,
  onBack,
  className,
  style,
  children,
}: {
  page: SheetPage;
  /** A stacked sheet's Back, which goes down to Reader tools. */
  onBack?: () => void;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const titled = page === "settings";
  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-t-[28px] border border-border/70 bg-background text-foreground shadow-[0_-24px_60px_color-mix(in_srgb,var(--foreground)_8%,transparent)]",
        className,
      )}
      style={style}
    >
      <div className="detent-sheet-handle" aria-hidden="true" />
      {(titled || onBack) && (
        <div className="detent-sheet-header">
          {onBack ? (
            <button
              type="button"
              aria-label="Back"
              onClick={onBack}
              className="detent-sheet-back focus-visible:outline-2 focus-visible:outline-ring"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path
                  d="m15 18-6-6 6-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          ) : (
            <span />
          )}
          <p className={cn("detent-sheet-title", SURFACE_TITLE_TYPE)}>
            {titled ? "Appearance" : ""}
          </p>
          <span />
        </div>
      )}
      {children}
    </div>
  );
}

/**
 * A sheet's page with the Reader's own panel on the sample book. Type,
 * page and chapter change the sample only. The paper is the app's own
 * setting, as in the Design bar, so the Paper tab turns this whole page.
 */
export function SamplePanel({
  page,
  onOpen,
}: {
  page: SheetPage;
  onOpen?: (page: SheetPage) => void;
}) {
  const [settings, setSettings] = useState<ReaderSettings>(SAMPLE_SETTINGS);
  const [tab, setTab] = useState<ReaderSettingsPanelTab>("type");
  const [status, setStatus] = useState<ReadingStatus>("reading");
  const [chapter, setChapter] = useState(WALDEN_READING.href);
  switch (page) {
    case "book":
      return (
        <ReaderControlMenu
          book={WALDEN_BOOK}
          bookActions={<BookActionsMenu status={status} onStatus={setStatus} />}
          chapterTitle={WALDEN_CHAPTERS.find((entry) => entry.href === chapter)?.title}
          pages={WALDEN_PAGES}
          chapterStartPages={WALDEN_START_PAGES}
          fontFamily={settings.fontFamily}
          fontSize={settings.fontSize}
          onOpenContents={() => onOpen?.("contents")}
          onOpenSettings={() => onOpen?.("settings")}
          onOpenNotes={() => onOpen?.("notes")}
          sample={{
            coverUrl: WALDEN.coverUrl,
            highlights: WALDEN_HIGHLIGHTS.length,
            notes: 0,
          }}
        />
      );
    case "contents":
      return (
        <ReaderContentsPanel
          isOpen
          toc={WALDEN_TOC}
          chapterEntries={WALDEN_CHAPTERS}
          chapterStartPages={WALDEN_START_PAGES}
          currentChapterHref={chapter}
          onNavigateToHref={(href) => {
            setChapter(href);
            return true;
          }}
          className="h-auto min-h-0 flex-1"
        />
      );
    case "settings":
      return (
        <ReaderSettingsPanel
          settings={settings}
          onUpdateSettings={(next) => setSettings((last) => ({ ...last, ...next }))}
          activeTab={tab}
          onActiveTabChange={setTab}
          className="mt-0 h-auto min-h-0 flex-1"
        />
      );
    case "notes":
      return <SampleNotebook />;
  }
}

/** When the sample's highlights were made: an evening, the same on every visit. */
const MARKED_AT = new Date(2026, 9, 18, 21, 40).getTime();

/** The Notebook on the sample's highlights, with its own filters. */
function SampleNotebook() {
  const [kind, setKind] = useState<NotebookKindFilter>("all");
  const [colors, setColors] = useState<HighlightColor[]>([]);
  const shown = WALDEN_HIGHLIGHTS.filter(
    (highlight) => kind !== "notes" && (colors.length === 0 || colors.includes(highlight.ink)),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden pb-4">
      <NotebookFilters
        kind={kind}
        colors={colors}
        onKindChange={setKind}
        onColorsChange={setColors}
        className="pt-1"
      />
      <div className="flex flex-col px-4 pt-2">
        {shown.map((highlight, index) => (
          <NotebookNote
            key={highlight.id}
            kind="highlight"
            text={highlight.text}
            canEdit={false}
            disabled={false}
            editing={false}
            onEdit={() => {}}
            onDelete={async () => false}
          >
            <HighlightBody
              text={highlight.text}
              color={highlight.ink}
              location={`p. ${WALDEN_PAGES.current + index}`}
              createdAt={MARKED_AT + index * 60_000}
              onSelect={() => {}}
            />
          </NotebookNote>
        ))}
        {shown.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {kind === "notes" ? "No notes in this book yet." : "Nothing in this ink."}
          </p>
        )}
      </div>
    </div>
  );
}
