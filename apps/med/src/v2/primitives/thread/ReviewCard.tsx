import * as stylex from "@stylexjs/stylex";
import type { TurnBlock } from "@/v2/behaviors/stream-store";
import { Button } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";

type ReviewBlock = Extract<TurnBlock, { kind: "review-card" }>;

/** Lines added and removed, in the review card and in the turn recap. */
export const lineCounts = stylex.create({
  added: { color: tokens.green },
  removed: { color: tokens.red },
});

// Discreet HandoffCard matching apps/med/src/web/components/session/HandoffCard.tsx
export function ReviewCard({
  block,
  onOpenReview,
}: {
  block: ReviewBlock;
  onOpenReview?: (reviewId: string) => void;
}) {
  return (
    <div data-slot="session-review-card" {...stylex.props(styles.reviewCard)}>
      <span {...stylex.props(styles.reviewIcon)}>
        <V2Icon name="review" size={14} />
      </span>
      <div {...stylex.props(styles.reviewBody)}>
        <div {...stylex.props(styles.reviewTitleRow)}>
          <span {...stylex.props(text.truncate, styles.reviewTitle)}>{block.title}</span>
        </div>
        <div {...stylex.props(text.mono, styles.reviewStats)}>
          <span>{block.files} files</span>
          <span {...stylex.props(lineCounts.added)}>+{block.added}</span>
          <span {...stylex.props(lineCounts.removed)}>−{block.removed}</span>
          <span>· {block.comments} notes</span>
        </div>
      </div>
      <Button
        variant="ghost"
        xstyle={styles.openReview}
        onClick={() => onOpenReview?.(block.reviewId)}
      >
        Open
      </Button>
    </div>
  );
}

const styles = stylex.create({
  // The card that hands a review off from the thread.
  reviewCard: {
    display: "flex",
    alignItems: "center",
    gap: 11,
    marginBlock: 4,
    paddingBlock: 10,
    paddingInline: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.panel,
  },
  reviewIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: tokens.fill,
    color: tokens.muted,
    flexShrink: 0,
  },
  reviewBody: { flex: "1", minWidth: 0 },
  reviewTitleRow: { display: "flex", alignItems: "center", gap: 7 },
  reviewTitle: {
    fontWeight: 550,
    fontSize: 13,
    color: tokens.text,
  },
  reviewStats: {
    marginTop: 2,
    fontSize: 11.5,
    display: "flex",
    gap: 8,
    color: tokens.faint,
  },
  // A plain colour: the label keeps it under the pointer, as it did before.
  openReview: { color: tokens.text },
});
