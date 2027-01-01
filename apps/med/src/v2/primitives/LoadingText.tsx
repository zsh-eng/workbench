import * as stylex from "@stylexjs/stylex";
import { motion } from "@/v2/theme/shared";

/** Reserve the label immediately. Keep the sweep on the text, independent
 * of the delayed reveal and the width of the containing row. */
export function LoadingText({ children, action }: { children: string; action?: boolean }) {
  return (
    <span {...stylex.props(motion.delayed)}>
      <span {...stylex.props(action ? motion.actionGleam : motion.gleam)}>{children}</span>
    </span>
  );
}
