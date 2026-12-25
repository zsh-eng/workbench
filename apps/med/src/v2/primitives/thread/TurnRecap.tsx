import * as stylex from "@stylexjs/stylex";
import { Button, IconButton } from "@/v2/primitives/controls";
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

/**
 * Turn recap, as classic Med's TurnRecap: one quiet line of facts, then
 * Review and Reply. Dismissed, it keeps its place out of sight, so nothing
 * in the thread moves.
 */
export function TurnRecap({
  reviewDock,
  shown,
  onOpenReview,
  onReply,
  onDismiss,
}: {
  reviewDock: ReviewDockFacts;
  shown: boolean;
  onOpenReview?: (reviewId: string) => void;
  onReply: () => void;
  onDismiss: () => void;
}) {
  return (
    <section
      aria-label="Turn recap"
      aria-hidden={shown ? undefined : true}
      inert={!shown}
      data-recap={shown ? "shown" : "hidden"}
      {...stylex.props(styles.recap, !shown && styles.recapHidden)}
    >
      {reviewDock.title && <h2 {...stylex.props(styles.title)}>{reviewDock.title}</h2>}
      <p {...stylex.props(text.num, styles.recapFacts)}>
        <span>
          {reviewDock.files.toLocaleString()} {reviewDock.files === 1 ? "file" : "files"}
        </span>
        <span {...stylex.props(styles.recapLines)}>
          <span {...stylex.props(lineCounts.added)}>+{reviewDock.added.toLocaleString()}</span>
          <span {...stylex.props(lineCounts.removed)}>−{reviewDock.removed.toLocaleString()}</span>
        </span>
      </p>
      <div {...stylex.props(styles.recapActions)}>
        <Button
          variant="primary"
          aria-keyshortcuts="Alt+Enter"
          xstyle={styles.recapButton}
          onClick={() => onOpenReview?.(reviewDock.reviewId)}
        >
          Review
          <span aria-hidden="true" {...stylex.props(text.num, styles.recapHint)}>
            ⌥↵
          </span>
        </Button>
        <Button variant="ghost" xstyle={[styles.recapButton, styles.recapReply]} onClick={onReply}>
          Reply
        </Button>
        <IconButton
          aria-label="Dismiss review prompt"
          xstyle={styles.recapClose}
          onClick={onDismiss}
        >
          <V2Icon name="x" size={13} />
        </IconButton>
      </div>
    </section>
  );
}

const styles = stylex.create({
  // The end of a turn: one quiet line of facts, then Review and Reply.
  recap: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    marginTop: 12,
  },
  title: { fontSize: 18, lineHeight: 1.4, fontWeight: 550, margin: 0, overflowWrap: "anywhere" },
  recapHidden: { visibility: "hidden" },
  recapFacts: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    columnGap: 7,
    rowGap: 2,
    margin: 0,
    color: tokens.muted,
    fontSize: 12,
    lineHeight: 1.5,
  },
  recapLines: { display: "inline-flex", gap: 5 },
  recapActions: { display: "flex", alignItems: "center", gap: 4 },
  recapButton: { height: 26, paddingInline: 8, fontSize: 12 },
  recapHint: { marginLeft: 2, opacity: 0.6, fontWeight: 400 },
  // A plain colour: Reply keeps it under the pointer.
  recapReply: { fontWeight: 450, color: tokens.text },
  recapClose: { marginLeft: "auto", color: tokens.faint },
});
