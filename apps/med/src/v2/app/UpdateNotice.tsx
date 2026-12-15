import * as stylex from "@stylexjs/stylex";
import type { UpdateNoticeState } from "@/v2/app/use-update-notice";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { motion } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

/**
 * Quiet floating status toast shown when the Med host or web build on disk is
 * newer than the running instance, or while a managed restart is in progress.
 */
export function UpdateNotice({ state }: { state: UpdateNoticeState }) {
  const { notice, restart, reload, dismiss } = state;
  if (!notice) return null;

  const message =
    notice.kind === "restarting"
      ? "Restarting Med…"
      : notice.kind === "failed"
        ? notice.message
        : notice.kind === "reload"
          ? "Med was updated."
          : notice.canRestart
            ? "Med was rebuilt."
            : "Med was rebuilt. Restart its server to use it.";

  const action =
    notice.kind === "reload"
      ? "Reload"
      : notice.kind === "failed"
        ? notice.retry
          ? "Try again"
          : null
        : notice.kind === "restart" && notice.canRestart
          ? "Restart"
          : null;

  return (
    <div
      role="status"
      aria-label="Med update"
      data-slot="update-notice"
      {...stylex.props(styles.notice)}
    >
      <span
        aria-hidden="true"
        {...stylex.props(
          styles.dot,
          notice.kind === "failed" && styles.dotFailed,
          notice.kind === "restarting" && motion.pulse,
        )}
      />
      <span {...stylex.props(styles.text)}>{message}</span>
      {action && (
        <Button
          variant="primary"
          xstyle={styles.action}
          onClick={action === "Reload" ? reload : restart}
        >
          {action}
        </Button>
      )}
      {notice.kind !== "restarting" && (
        <IconButton aria-label="Dismiss" xstyle={styles.dismiss} onClick={dismiss}>
          <V2Icon name="x" size={12} />
        </IconButton>
      )}
    </div>
  );
}

const rise = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(6px)" },
  to: { opacity: 1, transform: "none" },
});
const reduced = "@media (prefers-reduced-motion: reduce)";

const styles = stylex.create({
  notice: {
    position: "fixed",
    right: 16,
    bottom: 24,
    zIndex: 90,
    display: "flex",
    alignItems: "center",
    gap: 10,
    maxWidth: "min(420px, calc(100vw - 32px))",
    minHeight: 40,
    boxSizing: "border-box",
    paddingBlock: 6,
    paddingInlineStart: 14,
    paddingInlineEnd: 6,
    borderRadius: radius.md,
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowPop,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    animationName: { default: rise, [reduced]: "none" },
    animationDuration: "240ms",
    animationTimingFunction: ease.out,
  },
  dot: {
    flexShrink: 0,
    width: 7,
    height: 7,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
  },
  dotFailed: { backgroundColor: tokens.warning },
  text: { flex: "1", minWidth: 0, lineHeight: 1.45 },
  action: { flexShrink: 0, height: 28, paddingBlock: 0, paddingInline: 12, fontSize: 12 },
  dismiss: { flexShrink: 0, width: 24, height: 24 },
});
