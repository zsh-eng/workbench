import { PlaceNav } from "@/components/AppNavigation";
import { SAMPLE_LIBRARY } from "@/features/design/sample-library";
import {
  BookCover,
  COVER_SHADOW,
  Hairline,
} from "@/features/library/LibraryBooks";
import { HighlightBody, NotebookNote } from "@/features/reader/NotebookNote";
import { TimeChart, Total } from "@/features/reading-sessions/ReadingSessions";
import { buildSample } from "@/features/reading-sessions/sample-sessions";
import { getReadingFont } from "@/lib/reading-fonts";
import {
  buildReadingSessionsOverview,
  DEFAULT_READING_SESSION_RANGE,
  formatReadingDuration,
} from "@/lib/reading-session-stats";
import { cn } from "@/lib/utils";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { Switch, Tile, TileHead } from "../bento";
import { useFitScale } from "../fit";
import { Marked, PenText } from "./PenText";
import { SamplePanel, SheetSurface, type SheetPage } from "./sheets";
import { WALDEN_HIGHLIGHTS, WALDEN_PAGE, WALDEN_PAGES } from "./sample";

/** An iPhone's window, in CSS px. */
const PHONE = { width: 390, height: 844 };
const LORA = getReadingFont("lora").stack;

type Screen = "reader" | "library" | "highlights" | "sessions";

const SCREENS: { id: Screen; label: string }[] = [
  { id: "reader", label: "Reader" },
  { id: "library", label: "Library" },
  { id: "highlights", label: "Highlights" },
  { id: "sessions", label: "Sessions" },
];

const noop = () => {};

/** Links in the phone stay on this page; the sample books do not open. */
function stayHere(event: MouseEvent) {
  if ((event.target as Element).closest("a")) event.preventDefault();
}

/**
 * A place's titles as a phone sets them. The app sizes them for the
 * window, and this window is wider than the phone it draws.
 */
function PhonePlaces({
  current,
}: {
  current: "library" | "highlights" | "sessions";
}) {
  return (
    <div className="[&_a]:text-[22px]">
      <PlaceNav current={current} />
    </div>
  );
}

/**
 * The Reader on the Walden page, its book's sheet open over it: the page's
 * marks drawn by the pen, and Reader tools. A card opens its sheet over
 * the tools, with Back, as in the Reader.
 */
function ReaderScreen() {
  const [sheet, setSheet] = useState<SheetPage>("book");
  return (
    <div className="relative h-full overflow-hidden bg-background">
      <div className="px-9 pt-[58px]">
        <p className="text-center text-[9.5px] tracking-[0.16em] text-muted-foreground uppercase">
          Walden
        </p>
        <PenText
          nib="chisel"
          mark="highlight"
          className="mt-5 text-[15.5px] leading-[25px] text-foreground"
          style={{ fontFamily: LORA }}
        >
          <p>
            <Marked id="phone-a">{WALDEN_PAGE.marked}</Marked>
            {WALDEN_PAGE.before}
            <Marked ink="blue" id="phone-b">
              {WALDEN_PAGE.blue}
            </Marked>
            {WALDEN_PAGE.after}
          </p>
        </PenText>
      </div>
      <div aria-hidden="true" className="absolute inset-0 bg-black/20" />
      <SheetSurface
        page={sheet}
        onBack={sheet === "book" ? undefined : () => setSheet("book")}
        className="absolute inset-x-0 bottom-0 max-h-[calc(100%-56px)] border-b-0"
        style={{ height: sheet === "book" ? undefined : 560 }}
      >
        <SamplePanel page={sheet} onOpen={setSheet} />
      </SheetSurface>
    </div>
  );
}

function LibraryScreen() {
  const reading = SAMPLE_LIBRARY.slice(0, 3);
  const rest = SAMPLE_LIBRARY.slice(3);
  return (
    <div className="h-full overflow-hidden bg-background px-4 pt-[60px]">
      <PhonePlaces current="library" />
      <h2 className="mt-5 text-[12px] text-muted-foreground">
        Reading
        <span className="ml-1.5 font-numeric text-muted-foreground/60 tabular-nums">
          {reading.length}
        </span>
      </h2>
      <div className="mt-4 flex gap-4">
        {reading.map(({ book, coverUrl, progress }) => (
          <div key={book.id} className="w-[92px] shrink-0">
            <BookCover
              book={book}
              coverUrl={coverUrl}
              compact
              className={cn("aspect-[2/3] w-full rounded-[3px]", COVER_SHADOW)}
            />
            <Hairline value={progress} className="mt-2.5" />
          </div>
        ))}
      </div>
      <h2 className="sr-only">Books</h2>
      {/* The Library's book tile as it is set, without its actions and
          menus: on the sample they would write to the visitor's library. */}
      <ul className="mt-9 grid grid-cols-2 gap-x-5 gap-y-10">
        {rest.map(({ book, coverUrl }) => (
          <li key={book.id} className="min-w-0">
            <BookCover
              book={book}
              coverUrl={coverUrl}
              className={cn("aspect-[2/3] w-full rounded-[3px]", COVER_SHADOW)}
            />
            <h3 className="mt-3 line-clamp-2 font-serif text-[15.5px] leading-[1.18] font-normal">
              {book.title}
            </h3>
            <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
              {book.author}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HighlightsScreen() {
  return (
    <div className="h-full overflow-hidden bg-background px-4 pt-[60px]">
      <PhonePlaces current="highlights" />
      <p className="mt-6 font-serif text-[19px] leading-tight">Walden</p>
      <p className="mt-0.5 text-[12px] text-muted-foreground">
        Henry David Thoreau · {WALDEN_HIGHLIGHTS.length} highlights
      </p>
      <div className="mt-4">
        {WALDEN_HIGHLIGHTS.map((highlight, index) => (
          <NotebookNote
            key={highlight.id}
            kind="highlight"
            text={highlight.text}
            canEdit={false}
            disabled={false}
            editing={false}
            onEdit={noop}
            onDelete={async () => false}
          >
            <HighlightBody
              text={highlight.text}
              color={highlight.ink}
              location={`Reading · p. ${WALDEN_PAGES.current + index}`}
              createdAt={new Date(2026, 9, 18, 21, 40 + index).getTime()}
              onSelect={noop}
            />
          </NotebookNote>
        ))}
      </div>
    </div>
  );
}

function SessionsScreen() {
  const [now] = useState(() => Date.now());
  const overview = useMemo(() => {
    const { data } = buildSample(SAMPLE_LIBRARY, now);
    return buildReadingSessionsOverview({
      ...data,
      range: DEFAULT_READING_SESSION_RANGE,
      now,
    });
  }, [now]);
  return (
    <div className="h-full overflow-hidden bg-background px-4 pt-[60px]">
      <PhonePlaces current="sessions" />
      <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-7 [&_dd]:text-[30px]">
        <Total
          label="Reading time"
          value={formatReadingDuration(overview.totalActiveMs)}
        />
        <Total label="Days read" value={String(overview.activeDays)} />
        <Total
          label="Typical visit"
          value={formatReadingDuration(overview.averageSessionMs)}
        />
        <Total
          label="Books finished"
          value={String(overview.finishedBookCount)}
        />
      </dl>
      <TimeChart buckets={overview.timeBuckets} days />
    </div>
  );
}

const SCREEN_VIEWS: Record<Screen, () => ReactNode> = {
  reader: () => <ReaderScreen />,
  library: () => <LibraryScreen />,
  highlights: () => <HighlightsScreen />,
  sessions: () => <SessionsScreen />,
};

/**
 * The app, live: a phone of the Reader's real screens on the sample, the
 * book's sheet over the Walden page first. Everything in it works on the
 * sample and keeps nothing.
 */
export function PhoneTile() {
  const [screen, setScreen] = useState<Screen>("reader");
  const [areaRef, scale] = useFitScale<HTMLDivElement>(
    PHONE.width,
    PHONE.height,
    0.93,
  );
  return (
    <Tile
      place={[9, 4, 1, 7]}
      label="The app, live"
      className="flex flex-col items-stretch gap-5 px-6 pt-6 pb-6 md:px-7 md:pt-7 md:pb-[26px]"
    >
      <TileHead label="The app, live" />
      <div
        ref={areaRef}
        className="relative aspect-[390/844] w-full xl:aspect-auto xl:min-h-0 xl:flex-1"
      >
        <div
          role="group"
          aria-label={`${SCREENS.find((entry) => entry.id === screen)!.label}, on a phone`}
          className="absolute top-0 left-1/2 origin-top overflow-hidden rounded-[52px] bg-background text-foreground shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground)_9%,transparent),0_30px_60px_-30px_rgb(0_0_0/0.28)]"
          style={{
            width: PHONE.width,
            height: PHONE.height,
            transform: `translateX(-50%) scale(${scale})`,
            visibility: scale ? undefined : "hidden",
          }}
          onClickCapture={stayHere}
        >
          {/* Measured first: the pen marks the page's lines as drawn. */}
          {scale > 0 && SCREEN_VIEWS[screen]()}
        </div>
      </div>
      <Switch
        label="Screen"
        value={screen}
        options={SCREENS}
        onChange={setScreen}
        className="justify-center"
      />
    </Tile>
  );
}
