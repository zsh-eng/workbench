import { LoadingText } from "@/v2/primitives/LoadingText";
import * as stylex from "@stylexjs/stylex";
import type { SessionPlace } from "@/shared/agent-inbox";
import { AgentQuestions } from "@/v2/app/AgentQuestions";
import type { OwnedPermission, PermissionReply } from "@/shared/owned-session";
import { V2Icon } from "@/v2/theme/icons";
import { Button } from "@/v2/primitives/controls";
import { text } from "@/v2/theme/shared";
import { radius, tokens } from "@/v2/theme/tokens.stylex";
import { SESSION_PLACES } from "@/web/data/agent-inbox";

interface ComposerBannerProps {
  /** The agent waits for this answer. */
  permission: OwnedPermission | undefined;
  onAnswerPermission: (
    permissionId: string,
    optionId: string,
    reply?: PermissionReply,
  ) => Promise<void>;
  onNotice(message: string): void;
  /** The session is open in another place, which has its messages first. */
  elsewherePlace: SessionPlace | null | undefined;
  onFork?: () => void;
  isSession: boolean;
  /** The session's stream is lost and Med connects again. */
  reconnecting?: boolean;
}

/** What stands above the composer: a permission prompt, and why messages wait or cannot be sent. */
export function ComposerBanner({
  permission,
  onAnswerPermission,
  onNotice,
  elsewherePlace,
  onFork,
  isSession,
  reconnecting = false,
}: ComposerBannerProps) {
  return (
    <div {...stylex.props(styles.stack)}>
      {permission?.questions?.length ? (
        <AgentQuestions
          key={permission.id}
          permission={permission}
          questions={permission.questions}
          onReply={onAnswerPermission}
        />
      ) : (
        permission && (
          <div data-slot="permission-card" {...stylex.props(styles.permission)}>
            <div {...stylex.props(styles.permissionTitle)}>{permission.title}</div>
            {permission.detail && (
              <div {...stylex.props(text.mono, styles.permissionDetail)}>{permission.detail}</div>
            )}
            <div {...stylex.props(styles.options)}>
              {permission.options.map((opt) => (
                <Button
                  key={opt.id}
                  variant={opt.kind.startsWith("allow") ? "primary" : "ghost"}
                  xstyle={styles.option}
                  onClick={() =>
                    void onAnswerPermission(permission.id, opt.id).catch((err: unknown) =>
                      onNotice(err instanceof Error ? err.message : "Could not answer permission."),
                    )
                  }
                >
                  {opt.name}
                </Button>
              ))}
            </div>
          </div>
        )
      )}
      {elsewherePlace && (
        <div {...stylex.props(styles.hint, styles.external)}>
          <span>Open {SESSION_PLACES[elsewherePlace].open}. Close it there to send from Med.</span>
          {onFork && (
            <Button
              variant="ghost"
              xstyle={styles.fork}
              title="Continue on the same checkout. Queued messages stay in the original thread."
              onClick={() => onFork()}
            >
              <V2Icon name="fork" size={14} />
              Fork in Med
            </Button>
          )}
        </div>
      )}
      {reconnecting && (
        <div role="status" {...stylex.props(styles.hint, styles.warning)}>
          <LoadingText>Reconnecting to session stream…</LoadingText>
        </div>
      )}
      {!isSession && (
        <div {...stylex.props(styles.hint)}>Review-only thread — no agent session attached.</div>
      )}
    </div>
  );
}

const permissionInset = "10px";
const styles = stylex.create({
  stack: { minHeight: 0, display: "flex", flexDirection: "column", gap: 8 },
  // As classic Med's permission request: a raised card with an accent hairline.
  permission: {
    padding: permissionInset,
    borderRadius: radius.lg,
    backgroundColor: tokens.raised,
    boxShadow: `inset 0 0 0 1px ${tokens.accentLine}`,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  permissionTitle: { fontSize: 12.5, fontWeight: 500, color: tokens.text },
  permissionDetail: {
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: radius.sm,
    backgroundColor: tokens.fill,
    color: tokens.text,
    fontSize: 11.5,
    lineHeight: 1.5,
    wordBreak: "break-all",
  },
  options: { display: "flex", gap: 6, flexWrap: "wrap" },
  option: {
    borderRadius: `calc(${radius.lg} - ${permissionInset})`,
    height: 26,
    paddingBlock: 0,
    paddingInline: 10,
    fontSize: 12,
  },
  // A line on the thread's text edge: 10 pixels in from the bar that holds it.
  hint: { paddingInline: 10, fontSize: 12, lineHeight: 1.5, color: tokens.muted },
  external: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 },
  fork: {
    flexShrink: 0,
    gap: 5,
    whiteSpace: "nowrap",
    height: { default: 28, "@media (pointer: coarse)": 40 },
    paddingInline: 7,
    marginRight: -7,
    fontSize: 12,
  },
  warning: { color: tokens.warning },
});
