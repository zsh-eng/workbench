import * as stylex from "@stylexjs/stylex";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { V2Icon } from "@/v2/theme/icons";
import { motion } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";
import { tooltip } from "@/v2/primitives/Tooltip";

/** The reply arrow distinguishes a question from an unread update. */
export function StatusIndicator({ item }: { item: SidebarItem }) {
  if (item.activity === "working") {
    return (
      <span
        role="img"
        aria-label="Agent working"
        {...tooltip("Agent working")}
        {...stylex.props(styles.running, motion.spin)}
      />
    );
  }
  if (item.activity === "needs-input") {
    return (
      <span
        role="img"
        aria-label="Waiting for your reply"
        {...tooltip("Waiting for your reply")}
        {...stylex.props(styles.statusNeedsInput)}
      >
        <V2Icon name="reply" size={14} />
      </span>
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
  running: {
    width: 13,
    height: 13,
    boxSizing: "border-box",
    flexShrink: 0,
    borderRadius: "50%",
    borderWidth: 1.6,
    borderStyle: "solid",
    borderColor: tokens.muted,
    borderRightColor: tokens.line,
  },
  // Its right edge is 13px from the row's.
  status: {
    width: 7,
    height: 7,
    marginRight: 3,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
    flexShrink: 0,
  },
  statusNeedsInput: { display: "inline-flex", color: tokens.accent },
});
