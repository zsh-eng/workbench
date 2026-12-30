import type { FileDiffMetadata } from "@pierre/diffs";
import * as stylex from "@stylexjs/stylex";
import { memo, type ReactNode } from "react";
import { eachDiffLine } from "@/v2/behaviors/diff-lines";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";

/** While the syntax worker starts, let the reader read. Use the same line
 * numbers, gutter and wrapping as the unified diff. The live diff takes
 * over the comments, selection and syntax when its first rows are ready. */
export const PlainDiff = memo(function PlainDiff({ file }: { file: FileDiffMetadata }) {
  const rows: ReactNode[] = [];
  let largest = 1;
  eachDiffLine(
    file,
    (side, index, line, context) => {
      const value = (side === "old" ? file.deletionLines : file.additionLines)[index];
      largest = Math.max(largest, line);
      const change = context ? null : side === "old" ? styles.removed : styles.added;
      rows.push(
        <div key={side + line} {...stylex.props(styles.row, change)}>
          <span aria-hidden="true" {...stylex.props(styles.number)}>
            {line}
          </span>
          <span
            data-plain-line={line}
            data-line-type={side === "old" ? "change-deletion" : undefined}
            {...stylex.props(styles.code)}
          >
            {value?.replace(/\r?\n$/, "")}
          </span>
        </div>,
      );
    },
    (count) => {
      rows.push(
        <div
          key={"gap" + rows.length}
          {...stylex.props(styles.gap, rows.length > 0 && styles.between)}
        >
          {count} unmodified {count === 1 ? "line" : "lines"}
        </div>,
      );
    },
    (side) => {
      rows.push(
        <div
          key={"end" + rows.length}
          {...stylex.props(
            styles.row,
            side === "old" ? styles.removed : side === "new" && styles.added,
          )}
        >
          <span {...stylex.props(styles.marker)}>No newline at end of file</span>
        </div>,
      );
    },
  );
  return (
    <div
      data-slot="plain-diff"
      {...stylex.props(styles.lines, styles.gutter(String(largest).length))}
    >
      {rows}
    </div>
  );
});

const styles = stylex.create({
  lines: {
    gridColumn: "1",
    gridRow: "1",
    minWidth: 0,
    backgroundColor: tokens.canvas,
    fontFamily: font.mono,
    fontSize: 12.5,
    lineHeight: "21px",
    paddingBlock: 8,
  },
  gutter: (digits: number) => ({ "--plain-gutter": `calc(${digits + 3}ch + 2px)` }),
  row: {
    display: "grid",
    gridTemplateColumns: "var(--plain-gutter) minmax(0, 1fr)",
    minHeight: 21,
  },
  marker: { gridColumn: "2", paddingInline: "1ch", color: tokens.faint, fontStyle: "italic" },
  number: { color: tokens.faint, textAlign: "end", paddingInlineEnd: "1ch", userSelect: "none" },
  code: { tabSize: 2, paddingInline: "1ch", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  added: {
    backgroundColor: `color-mix(in srgb, ${tokens.green} 12%, ${tokens.canvas})`,
    boxShadow: `inset 3px 0 ${tokens.green}`,
  },
  removed: {
    backgroundColor: `color-mix(in srgb, ${tokens.red} 11%, ${tokens.canvas})`,
    boxShadow: `inset 3px 0 ${tokens.red}`,
  },
  gap: {
    marginInline: 8,
    marginBottom: 8,
    paddingInline: 8,
    lineHeight: "32px",
    fontFamily: font.ui,
    fontSize: 11.5,
    color: tokens.faint,
    backgroundColor: tokens.fill,
    borderRadius: radius.sm,
  },
  between: { marginTop: 8 },
});
