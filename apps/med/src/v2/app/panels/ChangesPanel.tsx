import { LoadingText } from "@/v2/primitives/LoadingText";
import * as stylex from "@stylexjs/stylex";
import type { Thread } from "@/shared/threads";
import type { WorkingChanges } from "@/v2/app/use-working-changes";
import { BranchDiffView } from "@/v2/primitives/DiffViewer";
import { tokens } from "@/v2/theme/tokens.stylex";

interface ChangesPanelProps {
  thread: Thread;
  changes: WorkingChanges;
}

/**
 * The Changes panel: the working diff of the thread's checkout.
 * `ThreadWorkspace` owns the box that it scrolls in.
 */
export function ChangesPanel({ thread, changes }: ChangesPanelProps) {
  if (changes.changesLoading) {
    return (
      <div {...stylex.props(styles.message)}>
        <LoadingText>Loading working diff…</LoadingText>
      </div>
    );
  }
  if (changes.changesError) {
    return <div {...stylex.props(styles.message, styles.error)}>{changes.changesError}</div>;
  }
  if (changes.changesFiles.length === 0) {
    return <div {...stylex.props(styles.message)}>Working tree is clean.</div>;
  }
  return (
    <BranchDiffView
      baseRef={thread.base ?? "HEAD"}
      headRef={thread.branch ?? "working"}
      files={changes.changesFiles}
      diffs={changes.changesDiffs}
    />
  );
}

const styles = stylex.create({
  message: { fontSize: 12.5, color: tokens.muted },
  error: { color: tokens.red },
});
