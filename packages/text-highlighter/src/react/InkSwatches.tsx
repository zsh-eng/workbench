export interface InkSwatch<T extends string = string> {
  id: T;
  /** CSS colour (or CSS variable) for the stroke swatch. */
  color: string;
}

export interface InkSwatchesProps<T extends string = string> {
  swatches: readonly InkSwatch<T>[];
  /** The group's accessible name. */
  label: string;
  isChosen: (id: T) => boolean;
  onChoose: (id: T) => void;
  /** Each stroke's accessible name, which says what a press does. */
  nameOf: (id: T, chosen: boolean) => string;
  /** For a filter: once one is chosen, the others are quieter. */
  dimOthers?: boolean;
  /** A press keeps the page's text selection, for passage tools. */
  keepSelection?: boolean;
  vertical?: boolean;
  /** "small" for a filter in a row of words: shorter strokes and narrower targets. */
  size?: "regular" | "small";
  className?: string;
  buttonClassName?: string;
}

const join = (...names: (string | false | undefined)[]) =>
  names.filter(Boolean).join(" ") || undefined;

/**
 * A row (or column) of chisel-cut highlighter stroke swatches, styled by
 * `@zsh-eng/text-highlighter/pen.css`. A small underline tick marks the
 * active ink. Shared across Reader and Arctic so highlight controls keep
 * one tactile language.
 */
export function InkSwatches<T extends string>({
  swatches,
  label,
  isChosen,
  onChoose,
  nameOf,
  dimOthers = false,
  keepSelection = false,
  vertical = false,
  size = "regular",
  className,
  buttonClassName,
}: InkSwatchesProps<T>) {
  const anyChosen = swatches.some(({ id }) => isChosen(id));
  return (
    <div
      role="group"
      aria-label={label}
      data-vertical={vertical ? "" : undefined}
      className={join("text-pen-swatches", className)}
    >
      {swatches.map(({ id, color }) => {
        const chosen = isChosen(id);
        const accessibleName = nameOf(id, chosen);
        return (
          <button
            key={id}
            type="button"
            data-ink={id}
            data-size={size === "small" ? "small" : undefined}
            data-dimmed={dimOthers && anyChosen && !chosen ? "" : undefined}
            aria-label={accessibleName}
            aria-pressed={chosen}
            title={accessibleName}
            onPointerDown={
              keepSelection
                ? (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }
                : undefined
            }
            onClick={() => onChoose(id)}
            className={join("text-pen-swatch-button", buttonClassName)}
          >
            <span
              aria-hidden="true"
              className="text-pen-swatch-mark"
              style={{ backgroundColor: color }}
            />
          </button>
        );
      })}
    </div>
  );
}
