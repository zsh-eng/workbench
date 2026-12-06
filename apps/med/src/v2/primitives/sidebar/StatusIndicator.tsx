import * as stylex from "@stylexjs/stylex";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { motion } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";
import { tooltip } from "@/v2/primitives/Tooltip";

/** At most one discreet 7px dot per row, matching SessionSidebar.tsx. */
export function StatusIndicator({ item }: { item: SidebarItem }) {
  if (item.activity === "working") {
    return (
      <span
        role="img"
        aria-label="Agent working"
        {...tooltip("Agent working")}
        {...stylex.props(styles.status, motion.pulse)}
      />
    );
  }
  if (item.activity === "needs-input") {
    return (
      <span
        role="img"
        aria-label="Waiting for your reply"
        {...tooltip("Waiting for your reply")}
        {...stylex.props(styles.status, styles.statusNeedsInput)}
      />
    );
  }
  if (item.unread) {
    return (
      <span
        role="img"
        aria-label="Unread updates"
        {...tooltip("Unread updates")}
        {...stylex.props(styles.status)}
      />
    );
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
