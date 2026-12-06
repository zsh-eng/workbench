import { cn } from "@/lib/utils";
import type { CSSProperties, ReactNode, Ref } from "react";

/**
 * The parts of a Design page: a bento of tiles. On a wide window (xl) the
 * board is 12 columns of 120 px rows with 16 px between, and each tile
 * takes its place on it. On a tablet the tiles flow in two columns, on a
 * phone in one, in the order they are written.
 */
export function Bento({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:auto-rows-[120px] xl:grid-cols-12">
      {children}
    </div>
  );
}

/** A tile's place on the 12-column board: first column, columns, first row, rows. */
export type TilePlace = readonly [
  column: number,
  columns: number,
  row: number,
  rows: number,
];

/**
 * One tile. Its colour is the paper's `secondary`, so it changes with the
 * paper. `tone="dark"` keeps a tile on dark paper in every paper, as an
 * empty page or the inks on dark are shown. `wide` gives the tile both
 * columns on a tablet.
 */
export function Tile({
  place,
  label,
  wide = false,
  tone = "tile",
  className,
  style,
  children,
}: {
  place: TilePlace;
  /** The tile's name for assistive technology, as its head says it. */
  label: string;
  wide?: boolean;
  tone?: "tile" | "dark" | "bare";
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const [column, columns, row, rows] = place;
  return (
    <section
      aria-label={label}
      style={
        {
          "--tile-column": `${column} / span ${columns}`,
          "--tile-row": `${row} / span ${rows}`,
          ...style,
        } as CSSProperties
      }
      className={cn(
        "relative min-w-0 overflow-hidden rounded-[28px] xl:[grid-column:var(--tile-column)] xl:[grid-row:var(--tile-row)]",
        wide && "md:col-span-2",
        tone === "tile" && "bg-secondary text-foreground",
        // The dark paper's tokens, on this tile only.
        tone === "dark" && "dark bg-background text-foreground",
        className,
      )}
    >
      {children}
    </section>
  );
}

/**
 * A tile's head: its name in small capitals at the left; at the right, its
 * switches and Tune.
 */
export function TileHead({
  label,
  children,
  className,
}: {
  label: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative z-10 flex min-h-3.5 flex-wrap items-center justify-between gap-x-4 gap-y-2",
        className,
      )}
    >
      <h2 className="text-[10.5px] leading-3.5 font-normal tracking-[0.14em] whitespace-nowrap text-muted-foreground uppercase">
        {label}
      </h2>
      {children && (
        <div className="flex items-center gap-[22px]">{children}</div>
      )}
    </div>
  );
}

export type SwitchOption<T extends string> = T | { id: T; label: string };

const idOf = <T extends string>(option: SwitchOption<T>) =>
  typeof option === "string" ? option : option.id;
const labelOf = <T extends string>(option: SwitchOption<T>) =>
  typeof option === "string" ? option : option.label;

/**
 * A row of words that act as one choice: the chosen word is in the ink's
 * weight, the others muted. Each word is a button with `aria-pressed`, and
 * its target reaches above and below the line.
 */
export function Switch<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  /** The choice's name, such as "Nib". */
  label: string;
  value: T;
  options: readonly SwitchOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex items-center gap-3.5 text-[12.5px] leading-none whitespace-nowrap",
        className,
      )}
    >
      {options.map((option) => {
        const id = idOf(option);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className="-my-3 cursor-pointer rounded-sm py-3 text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:font-medium aria-pressed:text-foreground"
          >
            {labelOf(option)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Opens a tile in place to tune it. The panel takes the button's place,
 * and the keyboard with it; Done brings both back.
 */
export function TuneButton({
  onClick,
  ref,
}: {
  onClick: () => void;
  /** For the keyboard to come back to when the panel closes. */
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      className="-my-3 flex cursor-pointer items-center gap-[5px] rounded-sm py-3 text-[12.5px] leading-none whitespace-nowrap text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <svg viewBox="0 0 12 12" aria-hidden="true" className="block w-[11px]">
        <path
          d="M2 4h8M2 8h8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
        <circle
          cx="4.5"
          cy="4"
          r="1.5"
          className="fill-secondary"
          stroke="currentColor"
          strokeWidth="1.1"
        />
        <circle
          cx="7.8"
          cy="8"
          r="1.5"
          className="fill-secondary"
          stroke="currentColor"
          strokeWidth="1.1"
        />
      </svg>
      Tune
    </button>
  );
}

/** A caption under a specimen, centred and quiet. */
export function Caption({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "text-center text-[12.5px] leading-[1.3] text-muted-foreground",
        className,
      )}
    >
      {children}
    </p>
  );
}
