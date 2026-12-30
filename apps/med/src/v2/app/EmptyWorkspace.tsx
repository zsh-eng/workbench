import { motion } from "@/v2/theme/shared";
import * as stylex from "@stylexjs/stylex";
import { Button } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { tokens } from "@/v2/theme/tokens.stylex";

interface EmptyWorkspaceProps {
  /**
   * A thread is on its way: the list is not here yet, or the selected thread
   * is not in it yet. The column stays empty; it does not say "No active threads".
   */
  waiting: boolean;
  pendingReview: boolean;
  needsLaunch: boolean;
  rightSidebarOpen: boolean;
  onNewThread: () => void;
}

/** The main column and right panel when no thread is open. */
export function EmptyWorkspace({
  pendingReview,
  needsLaunch,
  waiting,
  rightSidebarOpen,
  onNewThread,
}: EmptyWorkspaceProps) {
  return (
    <div {...stylex.props(styles.frame)}>
      <main {...stylex.props(styles.main)}>
        {needsLaunch ? (
          <div role="status" {...stylex.props(styles.hint)}>
            Run <code>med web</code> and open its launch link in this browser. This tab will
            reconnect automatically.
          </div>
        ) : (
          pendingReview && (
            <div role="status" {...stylex.props(styles.hint, motion.delayed)}>
              Opening review…
            </div>
          )
        )}
        {!waiting && (
          <>
            <div {...stylex.props(styles.heading)}>No active threads</div>
            <div {...stylex.props(styles.hint)}>
              Start a new thread or press ⌘K to open an Obsidian note.
            </div>
            <Button variant="primary" onClick={onNewThread}>
              <V2Icon name="plus" size={13} />
              New thread
            </Button>
          </>
        )}
      </main>
      {rightSidebarOpen && (
        <aside data-slot="v2-right-sidebar" {...stylex.props(styles.panel)}>
          {!waiting && "Select or create a thread to inspect its repo, reviews, and spend."}
        </aside>
      )}
    </div>
  );
}

const styles = stylex.create({
  frame: { flex: "1", minHeight: 0, display: "flex", overflow: "hidden" },
  main: {
    flex: "1",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    color: tokens.muted,
    padding: 24,
  },
  heading: { fontSize: 15, fontWeight: 560, color: tokens.text },
  hint: { fontSize: 13 },
  panel: {
    width: 284,
    flexShrink: 0,
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.line,
    backgroundColor: tokens.canvas,
    paddingTop: 16,
    paddingInline: 16,
    paddingBottom: 20,
    fontSize: 12.5,
    color: tokens.muted,
  },
});
