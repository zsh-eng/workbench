import {
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";

/**
 * The four inks, each a short stroke of the highlighter, cut as a highlight
 * is (.highlighter-stroke). A small tick of ink under a stroke marks it
 * chosen. Each stroke is a target 36 px tall. It is the one way the app offers
 * the inks: the highlight tools in a book, the notebook and Highlights
 * filters, and the home page's page.
 */
export function InkStrokes({
  label,
  isChosen,
  onChoose,
  nameOf,
  dimOthers = false,
  keepSelection = false,
  vertical = false,
  size = "regular",
  className,
  targetClassName,
}: {
  /** The group's accessible name. */
  label: string;
  isChosen: (ink: HighlightColor) => boolean;
  onChoose: (ink: HighlightColor) => void;
  /** Each stroke's accessible name, which says what a press does. */
  nameOf: (ink: HighlightColor, chosen: boolean) => string;
  /** For a filter: once one is chosen, the others are quieter. */
  dimOthers?: boolean;
  /** A press keeps the page's text selection, for the passage's tools. */
  keepSelection?: boolean;
  vertical?: boolean;
  /** "small" for a filter in a row of words: shorter strokes, and 30 px
   * wide targets, still 36 px tall. */
  size?: "regular" | "small";
  className?: string;
  /** The target's size, where a surface is narrower than 36 px. */
  targetClassName?: string;
}) {
  const anyChosen = HIGHLIGHT_COLORS.some(({ name }) => isChosen(name));
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("flex items-center", vertical && "flex-col", className)}
    >
      {HIGHLIGHT_COLORS.map(({ name }) => {
        const chosen = isChosen(name);
        const accessibleName = nameOf(name, chosen);
        return (
          <button
            key={name}
            type="button"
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
            onClick={() => onChoose(name)}
            className={cn(
              "group/ink relative flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-md transition-opacity duration-150 [-webkit-tap-highlight-color:transparent]",
              size === "small" ? "w-[30px]" : "w-9",
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              dimOthers && anyChosen && !chosen && "opacity-40",
              targetClassName,
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "highlighter-stroke relative transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] group-active/ink:scale-95 motion-reduce:transition-none motion-reduce:group-active/ink:scale-100",
                "[@media(hover:hover)_and_(pointer:fine)]:group-hover/ink:scale-[1.08]",
                size === "small" ? "h-[11px] w-[22px]" : "h-3 w-7",
                "after:absolute after:inset-x-[3px] after:-bottom-[5px] after:h-[1.5px] after:rounded-full after:bg-foreground after:opacity-0 after:transition-opacity after:duration-150 after:content-['']",
                chosen && "after:opacity-100",
              )}
              style={{ backgroundColor: `var(--${name}-secondary)` }}
            />
          </button>
        );
      })}
    </div>
  );
}
