import { useGoodreadsRating } from "@/features/earlier/store";
import goodreadsIcon from "@/features/journal/goodreads.png";
import { bookKeys } from "@/hooks/use-book-loader";
import { getBookRating, setBookRating, type BookRating } from "@/data/books";
import { cn } from "@/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { useState, useRef, type PointerEvent, type MouseEvent } from "react";
import "./book-rating.css";

const scores = [1, 2, 3, 4, 5] as const;

export function RatingMark({ bookId, rating }: { bookId: string; rating?: BookRating }) {
  const imported = useGoodreadsRating(bookId);
  if (!rating && imported) {
    const label = `Your Goodreads rating: ${imported} out of 5`;
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="inline-flex shrink-0 items-center gap-1 align-middle text-xs text-muted-foreground tabular-nums"
      >
        <Star className="size-3" fill="currentColor" aria-hidden />
        {imported}
        <img src={goodreadsIcon} alt="" className="size-3.5 rounded-[3px] grayscale opacity-75" />
      </span>
    );
  }
  if (!rating) return null;
  return (
    <span
      role="img"
      aria-label={`Rated ${rating} out of 5`}
      className="inline-flex shrink-0 items-center gap-0.5 text-muted-foreground"
    >
      {scores.slice(0, rating).map((score) => (
        <Star key={score} className="size-3" fill="currentColor" aria-hidden />
      ))}
    </span>
  );
}

const descriptions = [
  "How was it?",
  "Not for me",
  "It was okay",
  "I liked it",
  "I loved it",
  "A favourite",
];

/** A tap is a normal button activation. Only a sideways drag takes over
 * from the sheet, and crossing stars previews without writing to storage. */
function useRatingDrag(rating: BookRating | null | undefined, onRate: (score: BookRating) => void) {
  const [preview, setPreview] = useState<BookRating>();
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    left: number;
    width: number;
    axis?: "x" | "y";
  } | null>(null);
  const skipClick = useRef(false);

  function commit(button: HTMLButtonElement, score: BookRating) {
    if (score === rating) return;
    onRate(score);
    // The capturing button can be several stars away from the release.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const star = button.parentElement?.children[score - 1]?.querySelector(".rating-star");
    star?.animate([{ scale: "0.9" }, { scale: "1.13", offset: 0.4 }, { scale: "1" }], {
      duration: 240,
      easing: "ease-out",
    });
  }

  function start(e: PointerEvent<HTMLButtonElement>, score: BookRating) {
    if (!e.isPrimary || e.button !== 0) return;
    const { left, width } = e.currentTarget.parentElement!.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    setPreview(score);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left, width };
    skipClick.current = false;
  }

  function track(e: PointerEvent<HTMLButtonElement>) {
    const point = drag.current;
    if (!point || point.id !== e.pointerId) return;
    const dx = Math.abs(e.clientX - point.x),
      dy = Math.abs(e.clientY - point.y);
    if (!point.axis && Math.hypot(dx, dy) >= 5) {
      point.axis = dx > dy ? "x" : "y";
      if (point.axis === "y") setPreview(undefined);
      skipClick.current = true;
    }
    if (point.axis !== "x") return;
    const index = Math.floor(((e.clientX - point.left) / point.width) * scores.length);
    const score = scores[Math.max(0, Math.min(scores.length - 1, index))]!;
    setPreview(score);
    return score;
  }

  function cancel() {
    drag.current = null;
    setPreview(undefined);
  }

  function abort(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== e.pointerId) return;
    skipClick.current = true;
    cancel();
  }

  return {
    preview,
    button: (score: BookRating) => ({
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => start(e, score),
      onPointerMove: track,
      onPointerCancel: abort,
      onLostPointerCapture: abort,
      onPointerUp(e: PointerEvent<HTMLButtonElement>) {
        if (drag.current?.id !== e.pointerId) return;
        const end = track(e);
        cancel();
        if (end) commit(e.currentTarget, end);
      },
      onPointerEnter(e: PointerEvent<HTMLButtonElement>) {
        if (!drag.current && e.pointerType === "mouse") setPreview(score);
      },
      onPointerLeave() {
        if (!drag.current) setPreview(undefined);
      },
      onClick(e: MouseEvent<HTMLButtonElement>) {
        // The surrounding finish toast dismisses on a tap elsewhere.
        e.stopPropagation();
        if (!skipClick.current || e.detail === 0) commit(e.currentTarget, score);
        skipClick.current = false;
      },
    }),
  };
}

type RatingLayout = "tray" | "prompt" | "status";

/** All three surfaces edit the same local book. */
export function RatingStars({
  bookId,
  layout = "tray",
}: {
  bookId: string;
  layout?: RatingLayout;
}) {
  const imported = useGoodreadsRating(bookId);
  const { data: stored } = useQuery({
    queryKey: [...bookKeys.detail(bookId), "rating"],
    queryFn: () => getBookRating(bookId),
    networkMode: "always",
  });
  const save = useMutation({
    networkMode: "always",
    mutationFn: (rating: BookRating | undefined) => setBookRating(bookId, rating),
  });
  const rating = save.isPending ? save.variables : stored;
  return (
    <RatingControl
      layout={layout}
      rating={rating}
      imported={imported}
      onRate={save.mutate}
      celebrate={save.isSuccess && save.variables === 5}
      error={save.isError}
    />
  );
}

export function RatingControl({
  layout,
  imported,
  rating,
  onRate,
  celebrate,
  error,
}: {
  layout: RatingLayout;
  imported?: number;
  rating?: BookRating | null;
  onRate: (score: BookRating | undefined) => void;
  celebrate?: boolean;
  error?: boolean;
}) {
  const compact = layout !== "tray";
  const drag = useRatingDrag(rating, onRate);
  const fromGoodreads = !rating && !!imported;
  const shown = drag.preview ?? rating ?? imported ?? 0;
  return (
    <span className={compact ? "block" : "mt-4 block w-full max-w-76"}>
      <span
        role="group"
        aria-label={fromGoodreads ? `Your Goodreads rating: ${imported} out of 5` : "Your rating"}
        className={cn(
          "flex touch-none select-none",
          compact && "-ml-2 max-w-52",
          layout === "prompt" && "-mb-1.5",
        )}
      >
        {scores.map((score) => (
          <button
            key={score}
            type="button"
            aria-label={score === 1 ? "1 star" : `${score} stars`}
            aria-pressed={(rating ?? imported) === score}
            data-lit={score <= shown ? "" : undefined}
            data-preview={score === drag.preview ? "" : undefined}
            data-favourite={!compact && score === 5 && celebrate && rating === 5 ? "" : undefined}
            className={cn(
              "rating-choice grid min-w-0 flex-1 cursor-pointer place-items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-current",
              compact ? "h-11" : "h-14",
            )}
            {...drag.button(score)}
          >
            <span
              aria-hidden
              className={cn("rating-star", compact ? "size-6" : "w-[82%] max-w-12")}
            />
            {shown > score - 1 && shown < score && (
              <span
                aria-hidden
                className={cn(
                  "rating-star rating-fraction",
                  compact ? "size-6" : "w-[82%] max-w-12",
                )}
                style={{ clipPath: `inset(0 ${100 * (score - shown)}% 0 0)` }}
              />
            )}
          </button>
        ))}
      </span>
      {layout === "prompt" && !!imported && (
        <span className="block text-xs opacity-75">{imported} on Goodreads</span>
      )}
      {layout !== "prompt" && (
        // Reserve the action row before a first tap so the stars stay put.
        <span
          className={cn(
            "flex items-center gap-1",
            compact
              ? "min-h-9 text-xs text-muted-foreground"
              : "min-h-11 justify-center text-sm font-medium",
          )}
        >
          {!compact && (
            <span aria-live="polite">
              {fromGoodreads && !drag.preview
                ? `You rated it ${shown} on Goodreads`
                : descriptions[shown]}
            </span>
          )}
          {compact && !rating && (imported ? `${imported} on Goodreads` : "Not rated")}
          {rating && (
            <button
              type="button"
              className={cn(
                "rounded-xl text-muted-foreground underline decoration-current/40 underline-offset-4 hover:text-foreground",
                compact ? "min-h-9" : "min-h-11 px-2 text-[13px]",
              )}
              onClick={() => onRate(undefined)}
            >
              {imported
                ? compact
                  ? `Use Goodreads (${imported})`
                  : `Use Goodreads rating (${imported})`
                : "Clear rating"}
            </button>
          )}
        </span>
      )}
      {error && (
        <span role="alert" className="block text-sm">
          Couldn’t save your rating. Try again.
        </span>
      )}
    </span>
  );
}
