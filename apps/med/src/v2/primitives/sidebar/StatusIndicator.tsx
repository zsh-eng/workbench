import * as stylex from "@stylexjs/stylex";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { motion } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";

/** At most one discreet 7px dot per row, matching SessionSidebar.tsx. */
export function StatusIndicator({ item }: { item: SidebarItem }) {
  if (item.activity === "working") {
    return <span title="Agent working" {...stylex.props(styles.status, motion.pulse)} />;
  }
  if (item.activity === "needs-input") {
    return (
      <span
        title="Waiting for your reply"
        {...stylex.props(styles.status, styles.statusNeedsInput)}
      />
    );
  }
  if (item.unread) {
    return <span title="Unread updates" {...stylex.props(styles.status)} />;
  }
  return null;
}

const styles = stylex.create({
  // Its right edge is 13px from the row's.
  status: {
    width: 7,
    height: 7,
    marginRight: 3,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
    flexShrink: 0,
  },
  statusNeedsInput: { boxShadow: `0 0 0 2.5px ${tokens.accentSoft}` },
});
