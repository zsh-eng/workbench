import { cn } from "@/lib/utils";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { EASE_OUT, prefersReducedMotion } from "./lift-motion";

/*
 * Five stars in halves. `Stars` shows a rating; `StarRating` sets one: tap a
 * star's left half for the half, its right half for the whole, or slide
 * across the row. Sliding off the left end clears it. The stars are the
 * text colour; an empty star is the same shape, faint.
 *
 * A rating set by a tap fills star by star, left to right, as Airbnb's
 * does: each star's ink wipes in and the star swells, tips and settles, a
 * beat after the one before. Stars that empty dip, right to left. Under a
 * sliding finger each star answers at once. Five stars end with a small
 * wave down the row.
 */

/** Heroicons' solid star (MIT), in a 24 px box. */
const STAR =
  "M10.788 3.21c.448-1.077 1.976-1.077 2.424 0l2.082 5.006 5.404.434c1.164.093 1.636 1.545.749 2.305l-4.117 3.527 1.257 5.273c.271 1.136-.964 2.033-1.96 1.425L12 18.354 7.373 21.18c-.996.608-2.231-.29-1.96-1.425l1.257-5.273-4.117-3.527c-.887-.76-.415-2.212.749-2.305l5.404-.434 2.082-5.005Z";

const PLACES = [1, 2, 3, 4, 5] as const;

/** How much of the star in a place a rating fills. */
function fillOf(value: number, place: number): 0 | 0.5 | 1 {
  return value >= place ? 1 : value >= place - 0.5 ? 0.5 : 0;
}

/** "3½", "4", for a line of text. */
export function formatStars(value: number): string {
  const whole = Math.floor(value);
  return value % 1 ? `${whole || ""}½` : String(whole);
}

/** How much of a star's ink shows: the rest is clipped from its right. */
function clipOf(fill: number) {
  return `inset(0 ${100 - fill * 100}% 0 0)`;
}

/** The beat between one star and the next, filling and emptying. */
const FILL_BEAT = 55;
const EMPTY_BEAT = 28;

/** A filling star swells past its size, tips, and settles. */
const SWELL: Keyframe[] = [
  { transform: "scale(1) rotate(0deg)" },
  { transform: "scale(1.32) rotate(-9deg)", offset: 0.28 },
  { transform: "scale(0.93) rotate(3deg)", offset: 0.56 },
  { transform: "scale(1.04) rotate(0deg)", offset: 0.78 },
  { transform: "scale(1) rotate(0deg)" },
];
/** Under a sliding finger: a smaller swell, and no tip. */
const NUDGE: Keyframe[] = [
  { transform: "scale(1)" },
  { transform: "scale(1.16)", offset: 0.4 },
  { transform: "scale(1)" },
];
/** An emptying star dips. */
const DIP: Keyframe[] = [
  { transform: "scale(1)" },
  { transform: "scale(0.86)", offset: 0.45 },
  { transform: "scale(1)" },
];
/** Each keyframe eases out into the next, so the star never drifts. */
const SETTLE = "cubic-bezier(0.3, 0.7, 0.4, 1)";

/** How a star answers a change: when it starts, and whether it hurries. */
interface StarMove {
  delay: number;
  /** Under a sliding finger: at once, and briefly. */
  quick: boolean;
}

/** A star whose turn was not planned answers at once. */
const STILL: StarMove = { delay: 0, quick: false };

function Star({
  fill,
  size,
  move,
}: {
  fill: 0 | 0.5 | 1;
  size: number;
  /** It moves as it fills and empties; without one it only shows. */
  move?: StarMove;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const ink = useRef<SVGPathElement>(null);
  const last = useRef(fill);
  const moveRef = useRef(move);
  moveRef.current = move;
  useLayoutEffect(() => {
    const from = last.current;
    last.current = fill;
    const move = moveRef.current;
    if (!move || from === fill || prefersReducedMotion()) return;
    const grew = fill > from;
    const { delay, quick } = move;
    // The ink keeps its old edge until its turn.
    ink.current?.animate(
      { clipPath: [clipOf(from), clipOf(fill)] },
      {
        duration: quick ? 90 : grew ? 170 : 120,
        delay,
        easing: EASE_OUT,
        fill: "backwards",
      },
    );
    ref.current?.animate(grew ? (quick ? NUDGE : SWELL) : DIP, {
      duration: grew ? (quick ? 200 : 480) : 200,
      delay,
      easing: SETTLE,
    });
  }, [fill]);
  return (
    <svg
      ref={ref}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className="block"
    >
      <path d={STAR} fill="currentColor" opacity={0.14} />
      <path
        ref={ink}
        d={STAR}
        fill="currentColor"
        style={{ clipPath: clipOf(fill) }}
      />
    </svg>
  );
}

/** A rating to read: five small stars. */
export function Stars({
  value,
  size = 13,
  className,
}: {
  value: number;
  size?: number;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={`${formatStars(value)} out of 5 stars`}
      className={cn("inline-flex gap-px align-middle", className)}
    >
      {PLACES.map((place) => (
        <Star key={place} fill={fillOf(value, place)} size={size} />
      ))}
    </span>
  );
}

/** A rating to set, from ½ to 5 in halves; 0 is no rating. */
export function StarRating({
  value,
  onChange,
  size = 40,
  gap = 8,
  label = "Rating",
  entrance = false,
  className,
}: {
  value: number;
  onChange: (value: number) => void;
  /** A star's width; each has `gap` between it and the next. */
  size?: number;
  gap?: number;
  label?: string;
  /** The stars arrive one after another when the row first shows. */
  entrance?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const sliding = useRef(false);
  // When each star answers the change now being made, by its place.
  const [moves, setMoves] = useState<Record<number, StarMove>>({});

  // The row arrives star by star, once.
  useEffect(() => {
    if (!entrance || prefersReducedMotion()) return;
    const stars = ref.current?.querySelectorAll<HTMLElement>("[data-star]");
    stars?.forEach((star, index) =>
      star.animate(
        [
          { opacity: 0, transform: "scale(0.5)" },
          { opacity: 1, transform: "scale(1.08)", offset: 0.6 },
          { opacity: 1, transform: "scale(1)" },
        ],
        {
          duration: 380,
          delay: 160 + index * 50,
          easing: SETTLE,
          fill: "backwards",
        },
      ),
    );
  }, [entrance]);

  // Five stars: once they have filled, a wave runs down the row.
  const waved = useRef(value);
  useEffect(() => {
    const from = waved.current;
    waved.current = value;
    if (value !== 5 || from === 5 || prefersReducedMotion()) return;
    const filling = Math.max(
      0,
      ...Object.values(moves).map((move) => (move.quick ? 0 : move.delay)),
    );
    const stars = ref.current?.querySelectorAll<HTMLElement>("[data-star]");
    stars?.forEach((star, index) =>
      star.animate(
        [
          { transform: "translateY(0)" },
          { transform: "translateY(-7px)", offset: 0.4 },
          { transform: "translateY(0)" },
        ],
        { duration: 340, delay: filling + 300 + index * 45, easing: SETTLE },
      ),
    );
    // `moves` is the plan of this same change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const at = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect();
    // Off the left end, by a third of a star, is no rating.
    if (clientX < box.left - size / 3) return 0;
    const stars = ((clientX - box.left) / box.width) * 5;
    return Math.min(5, Math.max(0.5, Math.ceil(stars * 2) / 2));
  };
  const set = (next: number, quick = false) => {
    if (next === value) return;
    // Stars that fill take their turns from the left; stars that empty,
    // from the right.
    const plan: Record<number, StarMove> = {};
    const changed = PLACES.filter(
      (place) => fillOf(next, place) !== fillOf(value, place),
    );
    const ordered = next > value ? changed : [...changed].reverse();
    ordered.forEach((place, turn) => {
      plan[place] = {
        delay: quick ? 0 : turn * (next > value ? FILL_BEAT : EMPTY_BEAT),
        quick,
      };
    });
    setMoves(plan);
    onChange(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    sliding.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    set(at(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!sliding.current) return;
    const next = at(event.clientX);
    // A finger that moves to another value is sliding: no taking turns.
    set(next, true);
  };
  const end = () => {
    sliding.current = false;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowUp"
        ? 0.5
        : event.key === "ArrowLeft" || event.key === "ArrowDown"
          ? -0.5
          : null;
    const next =
      step !== null
        ? Math.min(5, Math.max(0, value + step))
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? 5
            : null;
    if (next === null) return;
    event.preventDefault();
    set(next);
  };

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={5}
      aria-valuenow={value}
      aria-valuetext={
        value ? `${formatStars(value)} out of 5 stars` : "Not rated"
      }
      data-star-rating=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
      // A slide along the row rates; a drag up or down still moves a sheet.
      className={cn(
        "inline-flex cursor-pointer touch-pan-y rounded-xl outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-4 focus-visible:ring-offset-background",
        className,
      )}
    >
      {PLACES.map((place) => (
        // Each star sits in a slot as wide as its share of the row, so a
        // touch maps to a star by its place across the row.
        <span
          key={place}
          data-star=""
          className="block"
          style={{ paddingInline: gap / 2, paddingBlock: gap / 2 }}
        >
          <Star
            fill={fillOf(value, place)}
            size={size}
            move={moves[place] ?? STILL}
          />
        </span>
      ))}
    </div>
  );
}
