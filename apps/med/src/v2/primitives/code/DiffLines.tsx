import type { DiffLineAnnotation, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import { FileDiff, type FileDiffOptions } from "@pierre/diffs/react";
import * as stylex from "@stylexjs/stylex";
import { useMemo, type PointerEvent, type ReactNode } from "react";
import { FIND_CURRENT, FIND_MATCH } from "@/v2/effects/use-document-find";
import { CODE_HIGHLIGHTER, CODE_THEMES } from "@/v2/theme/code";
import { useScopeTheme } from "@/v2/theme/ThemeScope";
import { font, tokens } from "@/v2/theme/tokens.stylex";

/**
 * The lines of one file's diff, drawn by Pierre: the same renderer as classic
 * Med's Changes. It has no header; the place that shows it names the file.
 *
 * Pierre draws again only for a new `file`, new `annotations` or new options,
 * so give it the same objects while they say the same, and one `onLines` for
 * the life of the view.
 */
export function DiffLines<Annotation>({
  file,
  annotations,
  renderAnnotation,
  selected,
  onLines,
  linesLabel = "Comment on this line",
  onDrawn,
}: {
  file: FileDiffMetadata;
  /** What is under a line: a comment thread, for example. */
  annotations?: DiffLineAnnotation<Annotation>[];
  renderAnnotation?: (annotation: DiffLineAnnotation<Annotation>) => ReactNode;
  /** The lines to show as chosen: those of a comment that the reader writes. */
  selected?: SelectedLineRange | null;
  /** The reader chose lines with the control beside a line's number. */
  onLines?: (range: SelectedLineRange) => void;
  /** The name of that control, for its tooltip and for a screen reader. */
  linesLabel?: string;
  /**
   * Pierre drew the lines, which it does after React's commit: find in the
   * page paints its matches then. One function for the life of the view.
   */
  onDrawn?: () => void;
}) {
  const theme = useScopeTheme();
  const options = useMemo<FileDiffOptions<Annotation, undefined>>(
    () => ({
      theme: CODE_THEMES,
      themeType: theme,
      preferredHighlighter: CODE_HIGHLIGHTER,
      diffStyle: "unified",
      overflow: "scroll",
      diffIndicators: "bars",
      lineDiffType: "word-alt",
      hunkSeparators: "line-info",
      disableFileHeader: true,
      enableGutterUtility: Boolean(onLines),
      onGutterUtilityClick: onLines,
      onPostRender: onDrawn && (() => onDrawn()),
      unsafeCSS: `[data-utility-button]::before { inset: 0; }
        [data-separator-content] { font-size: 11.5px; letter-spacing: 0.01em; }
        ${FIND_CSS}`,
    }),
    [theme, onLines, onDrawn],
  );
  // Pierre makes the control beside a line's number, with no name, and puts
  // it on the line that has the pointer. Pierre hears the pointer first, so
  // the control has its name before the pointer can come to it.
  const nameControl = (event: PointerEvent) => {
    for (const node of event.nativeEvent.composedPath()) {
      if (!(node instanceof ShadowRoot)) continue;
      const control = node.querySelector(`[data-utility-button]:not([aria-label="${linesLabel}"])`);
      control?.setAttribute("aria-label", linesLabel);
      control?.setAttribute("data-tooltip", linesLabel);
      return;
    }
  };
  return (
    <div
      data-slot="diff-lines"
      onPointerMove={onLines && nameControl}
      {...stylex.props(styles.surface)}
    >
      <FileDiff<Annotation>
        fileDiff={file}
        options={options}
        lineAnnotations={annotations}
        selectedLines={selected ?? null}
        renderAnnotation={renderAnnotation}
      />
    </div>
  );
}

// Find in the page paints its matches in Pierre's shadow root too: the rules
// of the two highlights (`effects/use-document-find.ts`) go in with its CSS.
const FIND_CSS = `::highlight(${FIND_MATCH}) { background-color: ${tokens.findMatch}; }
  ::highlight(${FIND_CURRENT}) { background-color: ${tokens.findCurrent}; }`;

// A changed line's colour on the canvas, with no alpha: the numbers stay over
// the code when a long line scrolls under them.
const tint = (colour: string, share: number) =>
  `color-mix(in srgb, ${colour} ${share}%, ${tokens.canvas})`;

const styles = stylex.create({
  // Pierre's variables, from v2's tokens: they pass into its shadow root.
  surface: {
    minWidth: 0,
    "--diffs-font-family": font.mono,
    "--diffs-font-size": "12.5px",
    "--diffs-line-height": "21px",
    "--diffs-header-font-family": font.ui,
    "--diffs-bg-context-override": tokens.canvas,
    "--diffs-bg-context-gutter-override": tokens.canvas,
    "--diffs-bg-separator-override": tint(tokens.text, 3.5),
    "--diffs-bg-buffer-override": tint(tokens.text, 2),
    "--diffs-fg-number-override": tokens.faint,
    "--diffs-addition-color-override": tokens.green,
    "--diffs-deletion-color-override": tokens.red,
    "--diffs-bg-addition-override": tint(tokens.green, 12),
    "--diffs-bg-addition-number-override": tint(tokens.green, 12),
    "--diffs-bg-addition-emphasis-override": tint(tokens.green, 28),
    "--diffs-bg-deletion-override": tint(tokens.red, 11),
    "--diffs-bg-deletion-number-override": tint(tokens.red, 11),
    "--diffs-bg-deletion-emphasis-override": tint(tokens.red, 26),
    "--diffs-bg-selection-override": tint(tokens.accent, 14),
    "--diffs-bg-selection-number-override": tint(tokens.accent, 20),
  },
});
