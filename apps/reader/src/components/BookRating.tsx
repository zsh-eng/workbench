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
function useRatingDrag(onRate: (score: BookRating) => void) {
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

  function start(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    const { left, width } = e.currentTarget.parentElement!.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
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

  return {
    preview,
    button: (score: BookRating) => ({
      onPointerDown: start,
      onPointerMove: track,
      onPointerCancel(e: PointerEvent<HTMLButtonElement>) {
        if (drag.current?.id === e.pointerId) cancel();
      },
      onPointerUp(e: PointerEvent<HTMLButtonElement>) {
        if (drag.current?.id !== e.pointerId) return;
        const end = track(e);
        cancel();
        if (end) onRate(end);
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
        if (!skipClick.current || e.detail === 0) onRate(score);
        skipClick.current = false;
      },
    }),
  };
}

/** The finish notification and the Library edit the same local book. */
export function RatingStars({ bookId, compact = false }: { bookId: string; compact?: boolean }) {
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
      compact={compact}
      rating={rating}
      imported={imported}
      onRate={save.mutate}
      celebrate={save.isSuccess && save.variables === 5}
      error={save.isError}
    />
  );
}

export function RatingControl({
  compact,
  imported,
  rating,
  onRate,
  celebrate,
  error,
}: {
  compact: boolean;
  imported?: number;
  rating?: BookRating | null;
  onRate: (score: BookRating | undefined) => void;
  celebrate?: boolean;
  error?: boolean;
}) {
  const drag = useRatingDrag((score) => {
    if (score !== rating) onRate(score);
  });
  const fromGoodreads = !rating && !!imported && !drag.preview;
  const shown = drag.preview ?? rating ?? imported ?? 0;
  return (
    <span className={compact ? "block" : "mt-4 block w-full max-w-76"}>
      <span
        role="group"
        aria-label={fromGoodreads ? `Your Goodreads rating: ${imported} out of 5` : "Your rating"}
        className={cn("flex touch-none select-none", compact && "-mb-1.5 -ml-2 max-w-52")}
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
      {compact && fromGoodreads && (
        <span className="block text-xs opacity-75">{shown} on Goodreads</span>
      )}
      {!compact && (
        // Keep every star under the finger after the first tap. Inserting
        // another row below would move the sheet and its hit targets.
        <span className="flex min-h-11 items-center justify-center gap-1 text-sm font-medium">
          <span aria-live="polite">
            <span key={shown} className="rating-words inline-block">
              {fromGoodreads ? `You rated it ${shown} on Goodreads` : descriptions[shown]}
            </span>
          </span>
          {rating && (
            <button
              type="button"
              className="rating-words min-h-11 rounded-xl px-2 text-[13px] text-muted-foreground underline decoration-current/40 underline-offset-4 hover:text-foreground"
              onClick={() => onRate(undefined)}
            >
              {imported ? `Use Goodreads rating (${imported})` : "Clear rating"}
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
