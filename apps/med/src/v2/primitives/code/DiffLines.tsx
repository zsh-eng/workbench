import { LoadingText } from "@/v2/primitives/LoadingText";
import {
  type DiffLineAnnotation,
  type FileDiffMetadata,
  type SelectedLineRange,
} from "@pierre/diffs";
import { FileDiff, type FileDiffOptions } from "@pierre/diffs/react";
import * as stylex from "@stylexjs/stylex";
import { useMemo, type PointerEvent, type ReactNode } from "react";
import { FIND_CURRENT, FIND_MATCH } from "@/v2/effects/use-document-find";
import { visibleDiffLines } from "@/v2/behaviors/diff-lines";
import { useDiffReady } from "@/v2/primitives/code/use-diff-ready";
import { PlainDiff } from "@/v2/primitives/code/PlainDiff";
import { CODE_HIGHLIGHTER, CODE_THEMES } from "@/v2/theme/code";
import { useScopeTheme } from "@/v2/theme/ThemeScope";
import { font, tokens } from "@/v2/theme/tokens.stylex";

// An estimate until Pierre has drawn the rows. A large gap in the patch is
// one separator, even when thousands of unchanged lines sit behind it.
export function diffHeight(file: FileDiffMetadata) {
  let height = 16 + visibleDiffLines(file) * 21;
  for (const hunk of file.hunks) {
    if (hunk.collapsedBefore) height += hunk === file.hunks[0] ? 40 : 48;
  }
  return height;
}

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
  // The worker may still be starting when React mounts the diff. Keep
  // the space through that gap. Later highlight passes keep the old lines.
  const { painted, drawn } = useDiffReady(file);
  const theme = useScopeTheme();
  const options = useMemo<FileDiffOptions<Annotation, undefined>>(
    () => ({
      theme: CODE_THEMES,
      themeType: theme,
      preferredHighlighter: CODE_HIGHLIGHTER,
      diffStyle: "unified",
      overflow: "wrap",
      diffIndicators: "bars",
      lineDiffType: "word-alt",
      hunkSeparators: "line-info",
      disableFileHeader: true,
      enableGutterUtility: Boolean(onLines),
      onGutterUtilityClick: onLines,
      onPostRender: (node, _instance, phase) => {
        if (phase === "unmount") return;
        // The first callback can be for an empty host while the worker
        // loads. Only remove the reservation once it contains lines.
        drawn(node);
        onDrawn?.();
      },
      unsafeCSS: `[data-utility-button]::before { inset: 0; }
        [data-separator-content] { font-size: 11.5px; letter-spacing: 0.01em; }
        ${FIND_CSS}`,
    }),
    [theme, onLines, onDrawn, drawn],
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
  // Keep this transient DOM bounded on large changes. Hot reads use
  // Pierre directly, with no second copy of the rows.
  const plain =
    !painted &&
    visibleDiffLines(file) <= 250 &&
    file.additionCharacterCount + file.deletionCharacterCount < 60000;
  return (
    <div
      data-slot="diff-lines"
      onPointerMove={onLines && nameControl}
      {...stylex.props(
        styles.surface,
        plain && styles.layers,
        !painted && !plain && styles.reserve(diffHeight(file)),
      )}
    >
      {plain && <PlainDiff file={file} />}
      {!plain && !painted && (
        <span {...stylex.props(styles.reading)}>
          <LoadingText>Drawing changes…</LoadingText>
        </span>
      )}
      <div {...stylex.props(plain && styles.layer)}>
        <FileDiff<Annotation>
          fileDiff={file}
          options={options}
          lineAnnotations={annotations}
          selectedLines={selected ?? null}
          renderAnnotation={renderAnnotation}
        />
      </div>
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
  layers: { display: "grid", gridTemplateColumns: "minmax(0,1fr)", alignItems: "start" },
  layer: { visibility: "hidden", gridColumn: "1", gridRow: "1", minWidth: 0 },
  reserve: (height: number) => ({ position: "relative", minHeight: height }),
  reading: {
    position: "absolute",
    insetInlineStart: 14,
    top: 10,
    fontSize: 12,
    color: tokens.muted,
    pointerEvents: "none",
  },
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
