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

function starClip(score: number, value: number) {
  const empty = Math.min(1, Math.max(0, score - value));
  return `inset(0 ${empty * 100}% 0 0)`;
}

/** Stagger only the changed stars. A later gesture can take over without
 * waiting for a timer, and rendering a stored rating never starts a wave. */
function useRatingWave() {
  const row = useRef<HTMLSpanElement>(null);
  const playing = useRef<Animation[]>([]);
  const arrival = useRef<Animation | null>(null);

  function stop() {
    for (const animation of playing.current) animation.cancel();
    playing.current = [];
    arrival.current = null;
  }

  function play(from: number, to: number) {
    stop();
    if (from === to || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const filling = to > from;
    const first = filling ? Math.floor(from) + 1 : Math.ceil(from);
    for (const score of scores) {
      const start = starClip(score, from);
      const end = starClip(score, to);
      if (start === end) continue;
      const star = row.current?.children[score - 1]?.querySelector(".rating-star");
      const fill = star?.querySelector(".rating-fill");
      if (!star || !fill) continue;
      const timing = {
        delay: Math.abs(score - first) * 28,
        easing: "ease-out",
        fill: "backwards",
      } as const;
      // Only the gold face moves across the paper. A partial Goodreads
      // star starts and ends at its exact fraction in either direction.
      const sweep = fill.animate(
        { clipPath: [start, end] },
        { ...timing, id: "rating-wave", duration: 125 },
      );
      if (score === to) arrival.current = sweep;
      playing.current.push(
        sweep,
        star.animate(
          filling
            ? [
                { transform: "scale(.92)" },
                { transform: "translateY(-2px) scale(1.13)", offset: 0.44 },
                { transform: "none" },
              ]
            : [
                { transform: "none" },
                { transform: "scale(.81)", offset: 0.63 },
                { transform: "scale(.92)" },
              ],
          { ...timing, duration: filling ? 235 : 175 },
        ),
      );
    }
  }

  // The sweep starts on press, the sparks on release. Give the flecks
  // 40ms to emerge from the tip just as the gold reaches the chosen star.
  function sparkDelay() {
    const sweep = arrival.current;
    if (!sweep) return 0;
    return Math.max(0, (sweep.effect?.getTiming().delay ?? 0) - Number(sweep.currentTime) - 40);
  }

  return { row, play, stop, sparkDelay };
}

/** A tap is a normal button activation. Only a sideways drag takes over
 * from the sheet, and crossing stars previews without writing to storage. */
function useRatingDrag(
  rating: BookRating | null | undefined,
  imported: number | undefined,
  onRate: (score: BookRating | undefined) => void,
) {
  const wave = useRatingWave();
  const saved = rating ?? imported ?? 0;
  const [preview, setPreview] = useState<BookRating>();
  const [spark, setSpark] = useState<{ score: BookRating; key: number; delay: number }>();
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    left: number;
    width: number;
    axis?: "x" | "y";
  } | null>(null);
  const skipClick = useRef(false);

  // Replay even when the same star is chosen again, without writing twice.
  // Neither a stored score nor the stars crossed while dragging start sparks.
  function choose(score: BookRating) {
    const delay = wave.sparkDelay();
    setSpark((last) => ({ score, key: (last?.key ?? 0) + 1, delay }));
    if (score !== rating) onRate(score);
  }

  function start(e: PointerEvent<HTMLButtonElement>, score: BookRating) {
    if (!e.isPrimary || e.button !== 0) return;
    const { left, width } = e.currentTarget.parentElement!.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSpark(undefined);
    wave.play(saved, score);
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
      wave.stop();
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
    wave.stop();
    cancel();
  }

  return {
    preview,
    spark,
    row: wave.row,
    clear() {
      setSpark(undefined);
      wave.play(saved, imported ?? 0);
      onRate(undefined);
    },
    button: (score: BookRating) => ({
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => start(e, score),
      onPointerMove: track,
      onPointerCancel: abort,
      onLostPointerCapture: abort,
      onPointerUp(e: PointerEvent<HTMLButtonElement>) {
        if (drag.current?.id !== e.pointerId) return;
        const end = track(e);
        cancel();
        if (end) choose(end);
      },
      onClick(e: MouseEvent<HTMLButtonElement>) {
        // The surrounding finish toast dismisses on a tap elsewhere.
        e.stopPropagation();
        if (!e.detail) wave.play(saved, score);
        if (!skipClick.current || !e.detail) choose(score);
        skipClick.current = false;
      },
    }),
  };
}

type RatingLayout = "tray" | "prompt";

/** The prepared EPUB can predate a rating edit. Read the live score for
 * both the menu label and the editor, independently of the parsed book. */
export function useBookRating(bookId: string) {
  return useQuery({
    queryKey: [...bookKeys.detail(bookId), "rating"],
    queryFn: () => getBookRating(bookId),
    networkMode: "always",
  }).data;
}

/** All three surfaces edit the same local book. */
export function RatingStars({
  bookId,
  layout = "tray",
}: {
  bookId: string;
  layout?: RatingLayout;
}) {
  const imported = useGoodreadsRating(bookId);
  const stored = useBookRating(bookId);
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
      error={save.isError}
    />
  );
}

export function RatingControl({
  layout,
  imported,
  rating,
  onRate,
  error,
}: {
  layout: RatingLayout;
  imported?: number;
  rating?: BookRating | null;
  onRate: (score: BookRating | undefined) => void;
  error?: boolean;
}) {
  const compact = layout !== "tray";
  const drag = useRatingDrag(rating, imported, onRate);
  const fromGoodreads = !rating && !!imported;
  const shown = drag.preview ?? rating ?? imported ?? 0;
  return (
    <span className={compact ? "block" : "mt-4 block w-full max-w-76"}>
      <span
        ref={drag.row}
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
            className={cn(
              "rating-choice relative grid min-w-0 flex-1 cursor-pointer place-items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-current",
              compact ? "h-11" : "h-14",
            )}
            {...drag.button(score)}
          >
            <span
              aria-hidden
              className={cn("rating-star", compact ? "size-6" : "w-[82%] max-w-12")}
            >
              <span className="rating-fill" style={{ clipPath: starClip(score, shown) }} />
              {drag.spark?.score === score && !error && (
                <span
                  key={drag.spark.key}
                  className="rating-spark"
                  style={{ animationDelay: `${drag.spark.delay}ms` }}
                  data-compact={compact || undefined}
                />
              )}
            </span>
          </button>
        ))}
      </span>
      {layout === "prompt" && !!imported && (
        <span className="block text-xs opacity-75">{imported} on Goodreads</span>
      )}
      {!compact && (
        // A dedicated 44px action row stays reserved even before the first
        // rating. The description and the stars never shift under a finger.
        <span className="flex min-h-[76px] flex-col items-center pt-2 text-center text-sm">
          <span className="font-medium leading-6" aria-live="polite">
            {fromGoodreads && !drag.preview
              ? `You rated it ${shown} on Goodreads`
              : descriptions[shown]}
          </span>
          {rating && (
            <button
              type="button"
              className="min-h-11 rounded-xl px-3 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-current"
              onClick={drag.clear}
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
