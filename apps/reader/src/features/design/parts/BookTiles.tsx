import type { Arrival } from "@/features/arrivals/arrival-store";
import { LIBRARY_ARRIVAL_LOOK } from "@/features/arrivals/arrival-store";
import { EmptyLibrary } from "@/features/library/EmptyLibrary";
import { BookCover, COVER_SHADOW } from "@/features/library/LibraryBooks";
import { ReaderChromeAccessory } from "@/features/reader/ReaderChromeAccessory";
import { cn } from "@/lib/utils";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Switch, Tile, TileHead } from "../bento";
import { useFitScale } from "../fit";
import { ALICE, MIDDLEMARCH, WALDEN, WALDEN_PAGES } from "./sample";

const ArrivingCover = lazy(() =>
  import("@/features/arrivals/ArrivingCover").then((module) => ({
    default: module.ArrivingCover,
  })),
);

/**
 * The Reader's prompt to go on where another device stopped: the phone was
 * further on. Its buttons do nothing here.
 */
export function PromptTile() {
  const [dismissed, setDismissed] = useState(0);
  return (
    <Tile
      place={[7, 3, 17, 1]}
      label="Prompt"
      className="grid min-h-[120px] place-items-center"
    >
      <ReaderChromeAccessory
        // Dismissed, it comes back, as the next newer position would.
        key={dismissed}
        kind="handoff"
        placement="top"
        currentPage={WALDEN_PAGES.current}
        prompt={{
          source: { words: "your phone", type: "mobile" },
          targetPage: 291,
          onJump: () => {},
          onDismiss: () => setDismissed((count) => count + 1),
        }}
      />
    </Tile>
  );
}

/** Each cover's place in the fan, on a stage 380 px wide. */
const FAN = [
  { sample: MIDDLEMARCH, left: 52, top: 12, turn: -8 },
  { sample: WALDEN, left: 216, top: 16, turn: 8 },
  { sample: ALICE, left: 134, top: 0, turn: 0 },
] as const;

/** A typeset cover as the PNG an EPUB would hold, for the arrival to draw. */
async function coverBlob(url: string): Promise<Blob | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 600;
  canvas.getContext("2d")?.drawImage(image, 0, 0, 400, 600);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** The import's steps, as a book from a file takes them, in ms from the start. */
const STEPS = [
  { at: 0, stage: "saving", fraction: 0 },
  { at: 700, stage: "reading", fraction: 0.25 },
  { at: 1500, stage: "preparing", fraction: 0.55 },
  { at: 2600, stage: "ready", fraction: 1 },
] as const;

function arrivalOf(cover: Blob, step: (typeof STEPS)[number]): Arrival {
  return {
    key: "design-walden-arrival",
    batch: 0,
    order: 0,
    fileName: "walden.epub",
    sourceFileId: null,
    title: WALDEN.book.title,
    author: WALDEN.book.author,
    cover,
    chapters: 19,
    bookId: null,
    existingBookId: null,
    existingCover: null,
    error: null,
    settled: false,
    presented: false,
    progress: { stage: step.stage, fraction: step.fraction },
    changedAt: performance.now(),
  };
}

/** Walden arriving, as a book does in the Library, step by step. */
function ArrivingWalden({ nonce }: { nonce: number }) {
  const [cover, setCover] = useState<Blob | null>(null);
  const [step, setStep] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void coverBlob(WALDEN.coverUrl).then((blob) => {
      if (!cancelled) setCover(blob);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [run, setRun] = useState(nonce);
  if (nonce !== run) {setRun(nonce);setStep(0);}
  useEffect(() => {
    if (!cover) return;
    const timers = STEPS.slice(1).map((next, index) =>
      window.setTimeout(() => setStep(index + 1), next.at),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [cover, nonce]);
  const arrival = useMemo(
    () => (cover ? arrivalOf(cover, STEPS[step]!) : null),
    [cover, step],
  );
  const plain = (
    <BookCover
      book={WALDEN.book}
      coverUrl={WALDEN.coverUrl}
      className="size-full"
    />
  );
  if (!arrival) return <span className="block size-full bg-secondary" />;
  return (
    <Suspense fallback={<span className="block size-full bg-secondary" />}>
      <ArrivingCover
        key={nonce}
        arrival={arrival}
        look={LIBRARY_ARRIVAL_LOOK}
        plain={plain}
        plainReady
        onSettled={() => {}}
        className="size-full"
      />
    </Suspense>
  );
}

/**
 * Covers: the Library's own, set, or Walden arriving as an import brings
 * it, in the Library's look. Choose Arriving again to watch it again.
 */
export function CoversTile() {
  const [view, setView] = useState<"set" | "arriving">("set");
  const [nonce, setNonce] = useState(0);
  const [stageRef, scale] = useFitScale<HTMLDivElement>(380, 0, 1);
  return (
    <Tile
      place={[7, 3, 18, 2]}
      label="Covers"
      className="flex min-h-[248px] flex-col gap-3 p-6 md:p-7"
    >
      <TileHead label="Covers">
        <Switch
          label="Covers"
          value={view}
          options={[
            { id: "set", label: "Set" },
            { id: "arriving", label: "Arriving" },
          ]}
          onChange={(next) => {
            setView(next);
            setNonce((count) => count + 1);
          }}
        />
      </TileHead>
      <div ref={stageRef} className="relative min-h-[180px] flex-1">
        <ul
          className="absolute top-0 left-1/2 h-[190px] w-[380px] origin-top"
          style={{ transform: `translateX(-50%) scale(${scale || 1})` }}
        >
          {FAN.map(({ sample, left, top, turn }) => (
            <li
              key={sample.book.id}
              className={cn(
                "absolute h-[168px] w-[112px] overflow-hidden rounded-[4px]",
                COVER_SHADOW,
              )}
              style={{
                left,
                top,
                rotate: `${turn}deg`,
                zIndex: sample === ALICE ? 2 : 1,
              }}
            >
              {view === "arriving" && sample === WALDEN ? (
                <ArrivingWalden nonce={nonce} />
              ) : (
                <BookCover
                  book={sample.book}
                  coverUrl={sample.coverUrl}
                  className="size-full"
                />
              )}
            </li>
          ))}
        </ul>
      </div>
    </Tile>
  );
}

/** The empty Library, on dark paper in any paper. */
export function EmptyPageTile() {
  return (
    <Tile
      place={[10, 3, 17, 3]}
      label="An empty page, on dark paper"
      tone="dark"
      // The rule keeps its edge on a dark page, where its paper is the page's.
      className="flex min-h-[392px] flex-col justify-between p-6 ring-1 ring-border ring-inset md:p-7"
    >
      <TileHead label="An empty page, on dark paper" />
      <EmptyLibrary
        onChooseFiles={() => {}}
        className="py-6 md:py-6 [&>p:first-of-type]:md:text-[28px]"
      />
      <span className="h-3.5" />
    </Tile>
  );
}
