import { RatingControl } from "@/components/BookRating";
import type { BookRating } from "@/data/books";
import { ReadingPrompt } from "@/features/reader/ReadingPrompt";
import { ReadingStatusChangeMessage } from "@/components/ReadingStatusChangeMessage";
import { ReaderChromeAccessory } from "@/features/reader/ReaderChromeAccessory";
import { ReaderHeader } from "@/features/reader/ReaderHeader";
import { ReaderFooter } from "@/features/reader/footer";
import { getReaderStatusPrompt } from "@/features/reader/hooks/use-reader-status-prompt";
import { NotesCapsule } from "@/features/reader/NotesIsland";
import { useIsMobile } from "@/hooks/use-mobile";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import {
  SAMPLE_CHAPTER_ENTRIES as CHAPTER_ENTRIES,
  SAMPLE_CHAPTER_START_PAGES as CHAPTER_START_PAGES,
  SAMPLE_TOTAL_PAGES as TOTAL_PAGES,
} from "./sample-book-fixture";
import { SAMPLE_BOOK_TITLE, SamplePage } from "./SamplePage";

export const CHROME_STATES = [
  { id: "start", label: "Start reading" },
  { id: "finish", label: "Last page" },
  { id: "again", label: "Set aside" },
  { id: "error", label: "Save error" },
  { id: "handoff", label: "Newer position" },
  { id: "none", label: "No prompt" },
] as const;

const SAVE_DELAY_MS = 700;

function chapterOfPage(page: number) {
  let chapter = 0;
  for (const [index, start] of CHAPTER_START_PAGES.entries()) if (page >= start) chapter = index;
  return chapter;
}

/**
 * The Reader's chrome on a still page: header, footer, the Notes capsule and
 * the reading prompts. Tap the page to show or hide the chrome. Saving and
 * jumping act only on this frame.
 */
export function ChromeSpecimen({ state, nonce }: { state: string; nonce: number }) {
  const isMobile = useIsMobile() ?? false;
  const [chromeVisible, setChromeVisible] = useState(true);
  const [page, setPage] = useState(17);
  const [dismissed, setDismissed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [rating, setRating] = useState<BookRating>();
  const [pending, setPending] = useState(false);
  const [replay, setReplay] = useState({ state, nonce });
  // A new state, or the same one again, brings the prompt back.
  if (replay.state !== state || replay.nonce !== nonce) {
    setReplay({ state, nonce });
    setDismissed(false);
    setRating(undefined);
    setConfirmed(false);
    setPending(false);
  }
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      setPending(false);
      if (state === "error") return;
      if (isMobile) {
        setConfirmed(true);
        return;
      }
      setDismissed(true);
      toast.success(
        <ReadingStatusChangeMessage
          previousStatus={state === "again" ? "dnf" : null}
          status={state === "finish" ? "finished" : "reading"}
        />,
      );
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pending, state, isMobile]);

  const status = getReaderStatusPrompt(
    state === "again" ? "dnf" : state === "finish" ? "reading" : null,
    state === "finish",
  );
  const dismiss = () => setDismissed(true);
  const handoff = !dismissed && state === "handoff" && (
    <ReaderChromeAccessory
      kind="handoff"
      placement="foot"
      currentPage={page}
      prompt={{
        source: { words: "your iPad", type: "tablet" },
        targetPage: 86,
        onJump: () => {
          setPage(86);
          dismiss();
        },
        onDismiss: dismiss,
      }}
    />
  );
  const prompt = !dismissed &&
    state !== "none" &&
    state !== "handoff" &&
    status && {
      ...status,
      confirmed,
      isPending: pending,
      error: state === "error" && !pending ? "Couldn’t update reading status. Try again." : "",
      onConfirm: () => setPending(true),
      onDismiss: dismiss,
    };
  const chapter = chapterOfPage(page);

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage onTap={() => setChromeVisible((visible) => !visible)} />
      <ReaderHeader
        chromeVisible={chromeVisible}
        accessory={!isMobile && prompt && <ReaderChromeAccessory kind="reading" prompt={prompt} />}
        bookTitle={SAMPLE_BOOK_TITLE}
        isMobile={isMobile}
        onBackToLibrary={() => {}}
        isMenuOpen={false}
        onOpenMenu={() => {}}
      />
      <ReaderFooter
        chromeVisible={chromeVisible}
        isMobile={isMobile}
        currentPage={page}
        totalPages={TOTAL_PAGES}
        currentChapterIndex={chapter}
        currentChapterEndIndex={chapter}
        displayChapterIndex={chapter}
        isContentsOpen={false}
        chapterEntries={CHAPTER_ENTRIES}
        chapterStartPages={CHAPTER_START_PAGES}
        onScrubPreview={() => {}}
        onScrubCommit={setPage}
        onGoToChapter={(index) => setPage(CHAPTER_START_PAGES[index])}
        onPrevChapter={() => setPage(CHAPTER_START_PAGES[Math.max(0, chapter - 1)])}
        onOpenContents={() => {}}
        prompt={
          handoff ||
          (isMobile && prompt && (
            <ReadingPrompt
              key={nonce}
              title={SAMPLE_BOOK_TITLE}
              prompt={prompt}
              onLibrary={dismiss}
              rating={<RatingControl compact rating={rating} onRate={setRating} />}
            />
          ))
        }
        noteAccessory={
          isMobile && (
            <NotesCapsule
              bookId="elements-sample"
              highlights={[]}
              draft={false}
              disabled={false}
              onJot={() => {}}
              onOpenNotebook={() => {}}
            />
          )
        }
      />
    </div>
  );
}
