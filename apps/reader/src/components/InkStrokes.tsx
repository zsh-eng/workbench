import {
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from "@/lib/highlight-constants";
import { InkSwatches, type InkSwatch } from "@zsh-eng/text-highlighter/react";

const READER_SWATCHES: readonly InkSwatch<HighlightColor>[] =
  HIGHLIGHT_COLORS.map(({ name }) => ({
    id: name,
    color: `var(--${name}-secondary)`,
  }));

/**
 * The four inks, each a short stroke of the highlighter, powered by
 * `InkSwatches` from `@zsh-eng/text-highlighter/react`. A small tick of ink
 * under a stroke marks it chosen. Each stroke is a target 36 px tall.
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
  return (
    <InkSwatches
      swatches={READER_SWATCHES}
      label={label}
      isChosen={isChosen}
      onChoose={onChoose}
      nameOf={nameOf}
      dimOthers={dimOthers}
      keepSelection={keepSelection}
      vertical={vertical}
      size={size}
      className={className}
      buttonClassName={targetClassName}
    />
  );
}
