import { cn } from "@/lib/utils";
import { SPRINGS } from "@workbench/elements/spring";
import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { prefersReducedMotion, springTiming } from "./lift-motion";

/*
 * Five stars in halves. `Stars` shows a rating; `StarRating` sets one: tap a
 * star's left half for the half, its right half for the whole, or slide
 * across the row. Sliding off the left end clears it. The stars are the
 * text colour; an empty star is the same shape, faint.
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

function Star({
  fill,
  size,
  lively,
}: {
  fill: 0 | 0.5 | 1;
  size: number;
  /** It pops as it fills. */
  lively: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const last = useRef(fill);
  useEffect(() => {
    const grew = fill > last.current;
    last.current = fill;
    if (!lively || !grew || prefersReducedMotion()) return;
    ref.current?.animate(
      { transform: ["scale(0.78)", "scale(1)"] },
      springTiming(SPRINGS.pop, size * 0.22),
    );
  }, [fill, lively, size]);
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
      {fill > 0 && (
        <path
          d={STAR}
          fill="currentColor"
          style={fill === 0.5 ? { clipPath: "inset(0 50% 0 0)" } : undefined}
        />
      )}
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
        <Star
          key={place}
          fill={fillOf(value, place)}
          size={size}
          lively={false}
        />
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
  className,
}: {
  value: number;
  onChange: (value: number) => void;
  /** A star's width; each has `gap` between it and the next. */
  size?: number;
  gap?: number;
  label?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const sliding = useRef(false);

  const at = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect();
    // Off the left end, by a third of a star, is no rating.
    if (clientX < box.left - size / 3) return 0;
    const stars = ((clientX - box.left) / box.width) * 5;
    return Math.min(5, Math.max(0.5, Math.ceil(stars * 2) / 2));
  };
  const set = (next: number) => {
    if (next !== value) onChange(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    sliding.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    set(at(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (sliding.current) set(at(event.clientX));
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
          className="block"
          style={{ paddingInline: gap / 2, paddingBlock: gap / 2 }}
        >
          <Star fill={fillOf(value, place)} size={size} lively />
        </span>
      ))}
    </div>
  );
}
