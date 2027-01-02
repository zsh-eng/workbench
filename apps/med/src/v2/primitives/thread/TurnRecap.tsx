import * as stylex from "@stylexjs/stylex";
import { tooltip } from "@/v2/primitives/Tooltip";
import { lineCounts } from "@/v2/primitives/thread/ReviewCard";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";

/** The facts of the turn's changes, for the recap at the thread's end. */
export interface ReviewDockFacts {
  readonly reviewId: string;
  readonly title?: string;
  readonly files: number;
  readonly added: number;
  readonly removed: number;
}

export function TurnRecap({
  reviewDock,
  onOpenReview,
}: {
  reviewDock: ReviewDockFacts;
  onOpenReview?: (reviewId: string) => void;
}) {
  return (
    <section aria-label="Turn recap" {...stylex.props(styles.recap)}>
      {reviewDock.title && (
        <h2 {...stylex.props(styles.title, text.documentTitle)}>{reviewDock.title}</h2>
      )}
      <button
        type="button"
        aria-keyshortcuts="Alt+Enter"
        {...tooltip("Open saved review · ⌥↵")}
        disabled={!onOpenReview}
        onClick={() => onOpenReview?.(reviewDock.reviewId)}
        {...stylex.props(text.num, styles.recapFacts)}
      >
        <span>
          {reviewDock.files.toLocaleString()} {reviewDock.files === 1 ? "file" : "files"} changed
        </span>
        <span {...stylex.props(lineCounts.added)}>+{reviewDock.added.toLocaleString()}</span>
        <span {...stylex.props(lineCounts.removed)}>−{reviewDock.removed.toLocaleString()}</span>
        <V2Icon name="arrow-right" size={12} />
      </button>
    </section>
  );
}

const styles = stylex.create({
  recap: { marginTop: 12 },
  title: { margin: 0, overflowWrap: "anywhere" },
  recapFacts: {
    display: "inline-flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    padding: 0,
    minHeight: 32,
    borderWidth: 0,
    cursor: "pointer",
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover": tokens.text },
    fontSize: 12.5,
  },
});
