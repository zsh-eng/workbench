import { ReadingStatusChangeMessage } from "@/components/ReadingStatusChangeMessage";
import { Button } from "@/components/ui/button";
import { DetentSheet } from "@/components/ui/detent-sheet";
import { dismissLiftToast, showLiftToast } from "@/components/ui/lift-toast";
import { formatStars, StarRating, Stars } from "@/components/ui/star-rating";
import { SamplePage } from "@/features/elements/specimens/SamplePage";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { Star } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  finishedOn,
  JUST_FINISHED,
  JUST_FINISHED_HIGHLIGHTS,
  SAMPLE_REVIEWS,
  type SampleReview,
} from "./review-samples";

/*
 * Design ideas → Reviews, on made-up books. `?view=`:
 * - `none`: what ships. Finished is a reading status, and a toast says so.
 * - `finish`: the last page turns, and a sheet asks how it was: five stars
 *   in halves, then a few words, which can begin from a highlight.
 * - `page`: your reviews, after Airbnb's: the average set large, how the
 *   ratings spread, then each book with its stars and words.
 */

type View = "none" | "finish" | "page";
const VIEWS: readonly View[] = ["none", "finish", "page"];

/** What a rating says, as Airbnb names its stars. */
const RATING_WORDS: Record<number, string> = {
  0.5: "Not for me at all",
  1: "Didn’t like it",
  1.5: "Mostly not for me",
  2: "It was OK",
  2.5: "OK, with good parts",
  3: "Liked it",
  3.5: "Liked it a lot",
  4: "Really liked it",
  4.5: "Nearly perfect",
  5: "Loved it",
};

function hoursRead(hours: number) {
  const whole = Math.floor(hours);
  const minutes = Math.round((hours - whole) * 60);
  return [whole && `${whole} hr`, minutes && `${minutes} min`]
    .filter(Boolean)
    .join(" ");
}

function Cover({
  review,
  className,
}: {
  review: SampleReview;
  className?: string;
}) {
  return (
    <img
      src={review.coverUrl}
      alt=""
      className={cn(
        "shrink-0 rounded-[3px] object-cover shadow-[0_1px_2px_rgb(0_0_0/0.12),0_6px_14px_-6px_rgb(0_0_0/0.3)]",
        className,
      )}
    />
  );
}

/**
 * The sheet that asks how a book was. The stars come first and alone; the
 * words appear once there is a rating, with the book's highlights to begin
 * from.
 */
function RateSheet({
  review,
  highlights = [],
  isOpen,
  onClose,
  onSave,
}: {
  review: SampleReview;
  highlights?: readonly string[];
  isOpen: boolean;
  onClose: () => void;
  onSave: (rating: number, words: string) => void;
}) {
  const [rating, setRating] = useState(review.rating);
  const [words, setWords] = useState(review.words ?? "");
  const rated = rating > 0;
  return (
    <DetentSheet
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Rate this book"
      titleHidden
      fit
    >
      <div className="px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 className="font-serif text-[22px] leading-[1.18] text-balance">
              You finished {review.title}
            </h2>
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              {review.days} days and {hoursRead(review.hours)} of reading,{" "}
              {review.highlights} highlights.
            </p>
          </div>
          <Cover review={review} className="h-[84px] w-[56px]" />
        </div>

        <div className="mt-5 flex flex-col items-center">
          <StarRating
            value={rating}
            onChange={setRating}
            label={`Your rating of ${review.title}`}
          />
          <p
            aria-live="polite"
            className="mt-0.5 h-5 font-serif text-[15px] text-muted-foreground italic"
          >
            {rated ? RATING_WORDS[rating] : "Tap a star, or slide across them"}
          </p>
        </div>

        <div
          inert={!rated}
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-300 ease-out",
            rated ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <textarea
              value={words}
              onChange={(event) => setWords(event.target.value)}
              rows={3}
              aria-label="Your review"
              placeholder="What will you remember about it?"
              className="mt-4 block w-full resize-none rounded-2xl bg-foreground/[0.04] px-4 py-3 text-[15px] leading-[1.5] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
            />
            {highlights.length > 0 && (
              <div className="mt-2.5">
                <p className="text-[12.5px] text-muted-foreground">
                  Begin from a highlight
                </p>
                <div className="-mx-5 mt-1.5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
                  {highlights.map((quote) => (
                    <button
                      key={quote}
                      type="button"
                      onClick={() =>
                        setWords((text) =>
                          text.includes(quote)
                            ? text
                            : `“${quote}”\n${text}`.trimEnd() + "\n",
                        )
                      }
                      className="max-w-[15rem] shrink-0 truncate rounded-full bg-[color-mix(in_srgb,var(--yellow-secondary)_55%,transparent)] px-3 py-1.5 font-serif text-[13.5px] italic outline-none focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.97]"
                    >
                      “{quote}”
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <span className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">
            Finished {format(finishedOn(review), "d MMMM")}
          </span>
          <Button variant="ghost" className="rounded-full" onClick={onClose}>
            Not now
          </Button>
          <Button
            className="rounded-full px-5"
            disabled={!rated}
            onClick={() => onSave(rating, words.trim())}
          >
            Save
          </Button>
        </div>
      </div>
    </DetentSheet>
  );
}

/** A button over the foot of the page that plays the view again. */
function Replay({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-background via-background/90 to-transparent px-6 pt-16 pb-[calc(env(safe-area-inset-bottom)+5.5rem)]">
      <Button variant="secondary" className="rounded-full" onClick={onClick}>
        {label}
      </Button>
    </div>
  );
}

function saidRated(rating: number, onEdit: () => void) {
  showLiftToast({
    icon: Star,
    message: (
      <>
        Rated <strong>{formatStars(rating)}</strong>{" "}
        {rating === 1 ? "star" : "stars"}.
      </>
    ),
    duration: 6000,
    action: { label: "Edit", onSelect: onEdit },
  });
}

/** What ships: the status changes, and a toast says so. */
function TodayView() {
  const [run, setRun] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        toast.success(
          <ReadingStatusChangeMessage
            previousStatus="reading"
            status="finished"
          />,
          {
            duration: 8000,
            action: { label: "Back to library", onClick: () => {} },
          },
        ),
      500,
    );
    return () => {
      window.clearTimeout(timer);
      dismissLiftToast();
    };
  }, [run]);
  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage />
      <Replay label="Finish again" onClick={() => setRun((n) => n + 1)} />
    </div>
  );
}

/** The last page turns, and the sheet asks how the book was. */
function FinishView() {
  const [run, setRun] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setOpen(true), 500);
    return () => {
      window.clearTimeout(timer);
      dismissLiftToast();
    };
  }, [run]);
  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage />
      <Replay
        label="Finish again"
        onClick={() => {
          setOpen(false);
          setRun((n) => n + 1);
        }}
      />
      <RateSheet
        key={run}
        review={JUST_FINISHED}
        highlights={JUST_FINISHED_HIGHLIGHTS}
        isOpen={open}
        onClose={() => setOpen(false)}
        onSave={(rating) => {
          setOpen(false);
          saidRated(rating, () => setOpen(true));
        }}
      />
    </div>
  );
}

/** One side of the wreath around the average; the other is its mirror. */
function Laurel({ mirrored }: { mirrored?: boolean }) {
  // Seven leaves up the outside of an arc, from its foot to its tip.
  const leaves = Array.from({ length: 7 }, (_, index) => {
    const angle = 250 - index * 20;
    const radians = (angle * Math.PI) / 180;
    return {
      x: 40 + 26 * Math.cos(radians),
      y: 34 - 26 * Math.sin(radians),
      turn: 48 - angle,
    };
  });
  return (
    <svg
      viewBox="0 0 44 68"
      aria-hidden="true"
      className={cn("h-[68px] w-[44px]", mirrored && "-scale-x-100")}
    >
      <path
        d="M31.1 58.4A26 26 0 0 1 23.3 14.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
        opacity="0.55"
      />
      {leaves.map((leaf) => (
        <path
          key={leaf.turn}
          d="M0 0C3-3.6 9-3.6 12.5 0 9 3.6 3 3.6 0 0Z"
          fill="currentColor"
          transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.turn})`}
        />
      ))}
    </svg>
  );
}

function ReviewEntry({ review }: { review: SampleReview }) {
  const [open, setOpen] = useState(false);
  const long = (review.words?.length ?? 0) > 150;
  return (
    <li className="border-b border-border/50 py-5 last:border-b-0">
      <div className="flex gap-3.5">
        <Cover review={review} className="h-[66px] w-[44px]" />
        <div className="min-w-0 flex-1">
          <h3 className="font-serif text-[17px] leading-snug">
            {review.title}
          </h3>
          <p className="text-[12.5px] text-muted-foreground">{review.author}</p>
          <p className="mt-1.5 flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <Stars value={review.rating} className="text-foreground" />
            <span>Finished {format(finishedOn(review), "d MMM")}</span>
          </p>
        </div>
      </div>
      {review.quote && (
        <blockquote className="mt-3.5 border-l-2 border-[var(--yellow-secondary)] pl-3 font-serif text-[15.5px] leading-[1.45] italic">
          “{review.quote}”
        </blockquote>
      )}
      {review.words && (
        <p
          className={cn(
            "mt-3 text-[14.5px] leading-[1.55]",
            long && !open && "line-clamp-3",
          )}
        >
          {review.words}
        </p>
      )}
      {long && (
        <button
          type="button"
          onClick={() => setOpen((shown) => !shown)}
          className="mt-1.5 text-[13.5px] font-medium underline underline-offset-[3px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
      <p className="mt-2.5 text-[12px] text-muted-foreground">
        {review.days} days, {hoursRead(review.hours)} of reading,{" "}
        {review.highlights} highlights
      </p>
    </li>
  );
}

/** Your reviews, after Airbnb's page of them. */
function ReviewsPageView() {
  const [reviews, setReviews] = useState(SAMPLE_REVIEWS);
  const [sort, setSort] = useState<"newest" | "highest">("newest");
  const [rating, setRating] = useState<SampleReview | null>(null);
  useEffect(() => dismissLiftToast, []);

  const rated = reviews.filter((review) => review.rating > 0);
  const waiting = reviews.filter((review) => review.rating === 0);
  const average =
    rated.reduce((sum, review) => sum + review.rating, 0) / rated.length;
  // A row holds its number and the half above it.
  const spread = [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    count: rated.filter((review) => Math.floor(review.rating) === stars).length,
  }));
  const most = Math.max(...spread.map((row) => row.count), 1);
  const longest = rated.reduce((a, b) => (b.hours > a.hours ? b : a));
  const marked = rated.reduce((a, b) => (b.highlights > a.highlights ? b : a));
  const shown = [...rated].sort((a, b) =>
    sort === "highest"
      ? b.rating - a.rating || a.finishedDaysAgo - b.finishedDaysAgo
      : a.finishedDaysAgo - b.finishedDaysAgo,
  );
  const facts = [
    ["This year", `${rated.length} books`],
    ["Longest read", `${longest.title}, ${hoursRead(longest.hours)}`],
    ["Most marked", `${marked.title}, ${marked.highlights}`],
  ];

  return (
    <div className="h-dvh w-full overflow-y-auto overscroll-contain bg-background text-foreground">
      <div className="mx-auto max-w-[34rem] px-5 pt-[max(env(safe-area-inset-top),1.25rem)] pb-[calc(env(safe-area-inset-bottom)+5rem)]">
        <h1 className="font-serif text-[28px] leading-tight">Reviews</h1>

        <section aria-label="Your ratings" className="mt-6">
          <div className="flex items-center justify-center gap-1">
            <Laurel />
            <p className="font-serif text-[64px] leading-none tabular-nums">
              {average.toFixed(1)}
            </p>
            <Laurel mirrored />
          </div>
          <p className="mt-2 text-center text-[13px] text-muted-foreground">
            Your average over {rated.length} books
          </p>

          <ol className="mx-auto mt-5 max-w-[17rem] space-y-1.5">
            {spread.map((row) => (
              <li
                key={row.stars}
                aria-label={`${row.stars} stars: ${row.count} books`}
                className="grid grid-cols-[0.75rem_minmax(0,1fr)_0.75rem] items-center gap-2.5 font-numeric text-[12px] text-muted-foreground tabular-nums"
              >
                <span>{row.stars}</span>
                <span className="h-1 overflow-hidden rounded-full bg-foreground/10">
                  <span
                    className="block h-full rounded-full bg-foreground"
                    style={{ width: `${(row.count / most) * 100}%` }}
                  />
                </span>
                <span className="text-right">{row.count}</span>
              </li>
            ))}
          </ol>

          <dl className="-mx-5 mt-6 flex overflow-x-auto border-y border-border/60 px-5 py-3.5 [scrollbar-width:none]">
            {facts.map(([label, value]) => (
              <div
                key={label}
                className="shrink-0 border-l border-border/60 px-4 first:border-l-0 first:pl-0"
              >
                <dt className="text-[12px] text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 font-serif text-[15.5px] whitespace-nowrap">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {waiting.map((review) => (
          <div
            key={review.id}
            className="mt-5 flex items-center gap-3.5 rounded-[18px] bg-foreground/[0.04] p-3.5"
          >
            <Cover review={review} className="h-[54px] w-[36px]" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-serif text-[16px]">{review.title}</p>
              <p className="text-[12.5px] text-muted-foreground">
                Finished {review.finishedDaysAgo} days ago, not rated yet
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="rounded-full px-4"
              onClick={() => setRating(review)}
            >
              Rate
            </Button>
          </div>
        ))}

        <div className="mt-7 flex items-center justify-between gap-3">
          <h2 className="font-serif text-[19px]">{rated.length} books rated</h2>
          <div
            role="group"
            aria-label="Order"
            className="flex rounded-full bg-foreground/[0.05] p-0.5 text-[12.5px]"
          >
            {(["newest", "highest"] as const).map((order) => (
              <button
                key={order}
                type="button"
                aria-pressed={sort === order}
                onClick={() => setSort(order)}
                className="rounded-full px-3 py-1 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
              >
                {order === "newest" ? "Newest" : "Highest"}
              </button>
            ))}
          </div>
        </div>
        <ol className="mt-1">
          {shown.map((review) => (
            <ReviewEntry key={review.id} review={review} />
          ))}
        </ol>
      </div>

      {rating && (
        <RateSheet
          key={rating.id}
          review={rating}
          isOpen
          onClose={() => setRating(null)}
          onSave={(stars, words) => {
            setReviews((all) =>
              all.map((review) =>
                review.id === rating.id
                  ? { ...review, rating: stars, words: words || undefined }
                  : review,
              ),
            );
            setRating(null);
            saidRated(stars, () => setRating({ ...rating, rating: stars }));
          }}
        />
      )}
    </div>
  );
}

export function ReviewsIdea() {
  const [params] = useSearchParams();
  const raw = params.get("view") as View | null;
  const view = raw && VIEWS.includes(raw) ? raw : "finish";
  if (view === "none") return <TodayView />;
  if (view === "page") return <ReviewsPageView />;
  return <FinishView />;
}
