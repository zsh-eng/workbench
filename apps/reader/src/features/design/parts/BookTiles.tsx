import type { Arrival } from "@/features/arrivals/arrival-store";
import { LIBRARY_ARRIVAL_LOOK } from "@/features/arrivals/arrival-store";
import { installCoverHover } from "@/features/library/cover-hover";
import { BookCover, COVER_SHADOW } from "@/features/library/LibraryBooks";
import { SAMPLE_LIBRARY } from "../sample-library";
import { cn } from "@/lib/utils";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Switch, Tile, TileHead } from "../bento";

import { WALDEN } from "./sample";

const ArrivingCover = lazy(() =>
  import("@/features/arrivals/ArrivingCover").then((module) => ({
    default: module.ArrivingCover,
  })),
);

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
    sheet: null,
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
  if (nonce !== run) {
    setRun(nonce);
    setStep(0);
  }
  useEffect(() => {
    if (!cover) return;
    const timers = STEPS.slice(1).map((next, index) =>
      window.setTimeout(() => setStep(index + 1), next.at),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [cover, nonce]);
  const arrival = useMemo(() => (cover ? arrivalOf(cover, STEPS[step]!) : null), [cover, step]);
  const plain = <BookCover book={WALDEN.book} coverUrl={WALDEN.coverUrl} className="size-full" />;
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

const BOOKS = ["pride", "walden", "time-machine"].map((name) =>
  SAMPLE_LIBRARY.find(({ book }) => book.id === "elements-" + name)!,
);

const VIEWS = [
  { id: "library", label: "Library" },
  { id: "preview", label: "Preview" },
  { id: "arriving", label: "Arrival" },
] as const;

export function CoversTile() {
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("library");
  const [chosen, choose] = useState(0);
  const [nonce, replay] = useState(0);
  const preview = view === "preview";
  const arriving = view === "arriving";
  const surface = useRef<HTMLDivElement>(null);
  const flight = useRef<{ link: HTMLElement; from: DOMRect } | null>(null);
  function changeView(next: typeof view, index = chosen) {
    if (next === view) return;
    const link = surface.current?.querySelector<HTMLElement>(
      preview ? "a" : `a:nth-child(${index + 1})`,
    );
    if (
      link &&
      next !== "arriving" &&
      !arriving &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      flight.current = { link, from: link.getBoundingClientRect() };
    }
    choose(index);
    setView(next);
  }
  useLayoutEffect(() => {
    const pending = flight.current;
    if (!pending) return;
    flight.current = null;
    const { link, from } = pending;
    const to = link.getBoundingClientRect();
    if (!to.width) return;
    const x = from.left + from.width / 2 - to.left - to.width / 2;
    const y = from.top + from.height / 2 - to.top - to.height / 2;
    const transform = `translate3d(${x}px,${y}px,0) scale(${from.width / to.width})`;
    const animation = link.animate([{ transform }, { transform: "none" }], {
      duration: 280,
      easing: "cubic-bezier(.2,.75,.22,1)",
    });
    return () => animation.cancel();
  }, [view, chosen]);
  // Rebind the current jacket without unmounting the focused link.
  useLayoutEffect(() => installCoverHover(surface.current), [view, chosen]);
  return (
    <Tile
      place={[1, 8, 4, 4]}
      label="Covers"
      wide
      className="flex flex-col gap-6 p-6 md:p-7 @container"
    >
      <TileHead label="Covers">
        <Switch
          label="Covers"
          value={view}
          options={VIEWS}
          onChange={(id) => {
            changeView(id);
            if (id === "arriving") replay(nonce + 1);
          }}
        />
      </TileHead>
      <div
        ref={surface}
        data-cover-preview={preview ? "" : undefined}
        className={cn(
          "flex flex-1 items-center justify-center gap-[5%] [container-type:inline-size]",
          preview ? "min-h-[300px]" : "min-h-[160px]",
        )}
      >
        {BOOKS.map(({ book, coverUrl }, index) => {
          if (preview && index !== chosen) return null;
          const closeOrOpen = () => {
            changeView(preview ? "library" : "preview", index);
          };
          return (
            <a
              key={book.id}
              data-cover-item={preview ? undefined : "sample"}
              href={coverUrl}
              role="button"
              aria-label={preview ? "Return to covers" : "Preview " + book.title}
              onClick={(e) => {
                e.preventDefault();
                closeOrOpen();
              }}
              onKeyDown={(e) => {
                if (e.key === " " || (preview && e.key === "Escape")) {
                  e.preventDefault();
                  if (!e.repeat) closeOrOpen();
                }
              }}
              className={cn(
                "relative block aspect-[2/3] rounded-[3px] outline-offset-8 focus-visible:outline-2 focus-visible:outline-ring",
                preview
                  ? "w-[min(65%,240px)] cursor-zoom-out"
                  : "w-[min(28%,210px)] cursor-zoom-in",
              )}
            >
              {arriving && book.id === WALDEN.book.id ? (
                <span className={cn("block size-full overflow-hidden rounded-[3px]", COVER_SHADOW)}>
                  <ArrivingWalden nonce={nonce} />
                </span>
              ) : (
                <BookCover
                  motion={preview ? "hinge" : "quiet"}
                  book={book}
                  coverUrl={coverUrl}
                  className={cn("size-full", COVER_SHADOW)}
                />
              )}
            </a>
          );
        })}
      </div>
      {preview ? (
        <Switch
          label="Preview book"
          value={BOOKS[chosen]!.book.id}
          options={BOOKS.map(({ book }) => ({
            id: book.id,
            label: book.author!.split(" ").at(-1)!,
          }))}
          onChange={(id) => choose(BOOKS.findIndex(({ book }) => book.id === id))}
          className="justify-center"
        />
      ) : (
        <p className="text-center text-[13px] text-muted-foreground">
          {arriving
            ? "Choose Arrival again to replay the import."
            : "Select a cover for a closer look."}
        </p>
      )}
    </Tile>
  );
}
