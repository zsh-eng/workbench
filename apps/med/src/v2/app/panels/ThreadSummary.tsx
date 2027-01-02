import * as stylex from "@stylexjs/stylex";
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import type { ThreadUsage } from "@/shared/model-usage";
import type { Thread } from "@/shared/threads";
import { linkedPullsOf } from "@/v2/app/daemon-adapter";
import {
  ContextDetails,
  ContextMeter,
  SpendDetails,
  countedSpend,
  dollars,
  modelName,
  type ShownContext,
} from "@/v2/app/panels/UsageRows";
import { agentState, type Agent } from "@/v2/app/SessionAgents";
import { useDocumentEvent } from "@/v2/effects/use-event";
import { lineCounts } from "@/v2/primitives/thread/ReviewCard";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon, type V2IconName } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";
import type { OwnedSession } from "@/web/data/owned-session";
import { clippedTooltip } from "@/v2/primitives/Tooltip";

interface ThreadSummaryProps {
  thread: Thread;
  agents: Agent[];
  activeAgent?: string;
  onOpenAgent: (id: string) => void;
  onOpenPull: (url: string) => void;
  onOpenChanges: () => void;
  onClose: (restoreFocus?: boolean) => void;
  agentLabel: string;
  /** The session that Med runs for this thread, if it runs one. */
  ownedState: OwnedSession["state"];
  activeReviewId: string | null;
  onOpenReview: (reviewId: string) => void;
  usage: ThreadUsage | null;
  /** Sends the agent's own /compact as the thread's next message. Without it,
   * the open Context section has no Compact button. */
  onCompact?: () => void;
}

function agentCounts(agents: Agent[]) {
  const states = agents.map(agentState);
  return ["Working", "Failed", "Done"]
    .flatMap((state) => {
      const count = states.filter((s) => s === state).length;
      return count ? [count + " " + state.toLowerCase()] : [];
    })
    .join(" · ");
}

export function ThreadSummary({
  agents,
  activeAgent,
  onOpenAgent,
  onOpenChanges,
  onOpenPull,
  onClose,
  thread,
  agentLabel,
  ownedState,
  activeReviewId,
  onOpenReview,
  usage,
  onCompact,
}: ThreadSummaryProps) {
  const root = useRef<HTMLElement | null>(null);
  const mount = useCallback((node: HTMLElement | null) => {
    root.current = node;
    node?.focus({ preventScroll: true });
  }, []);
  // When floating, yield to the transcript. Toolbar and panel actions stay independent.
  function dismiss(event: Event) {
    const node = root.current;
    const target = event.target;
    if (
      node &&
      target instanceof Node &&
      !node.contains(target) &&
      node.parentElement?.contains(target) &&
      getComputedStyle(node).position === "absolute"
    )
      onClose(false);
  }
  useDocumentEvent("pointerdown", dismiss, { capture: true });
  useDocumentEvent("focusin", dismiss);
  const working = ownedState?.status === "working" || thread.state === "working";

  // The host's reading of the session's context, or what Med's runner reports
  // before the transcript has a request. With the runner's account of what
  // fills the window, the section shows the runner's figures, which the
  // account adds up to.
  const read =
    usage?.context && usage.context.sessionId === (thread.session?.id ?? thread.id)
      ? usage.context
      : undefined;
  const ran = ownedState?.context;
  const ranContext: ShownContext | undefined = ran && {
    used: ran.used,
    window: ran.total,
    windowFrom: "agent",
  };
  const breakdown = ran?.breakdown;
  const context = breakdown ? ranContext : (read ?? ranContext);

  // The agent with its model, as "Claude Opus 5.5": the model of the last
  // request, else the one chosen for the session that Med runs.
  const chosen = ownedState?.settings.find((setting) => setting.category === "model");
  const model =
    read?.model ??
    (thread.session?.agent === "acp"
      ? chosen?.options.find((option) => option.value === chosen.value)?.name
      : undefined) ??
    chosen?.value;
  const agent = model && model !== "default" ? `${agentLabel} ${modelName(model)}` : agentLabel;

  const spend = countedSpend(usage);
  const compact =
    onCompact &&
    ownedState &&
    ownedState.status !== "exited" &&
    ownedState.commands.some((command) => command.name === "compact")
      ? { working: ownedState.status === "working", onCompact }
      : undefined;
  // Reviews that came from a pull request live in the Pull requests section.
  const ownReviews = thread.reviews.filter((review) => !review.fromPull);
  // One of several reviews is marked as the one on screen.
  const several = ownReviews.length > 1;
  const pulls = linkedPullsOf(thread);

  const checkout = thread.checkout ?? thread.repository?.path;
  return (
    <section
      aria-label="Summary"
      id="thread-summary"
      ref={mount}
      tabIndex={-1}
      {...stylex.props(styles.root)}
    >
      <div {...stylex.props(styles.title)}>
        Summary
        <IconButton shape="pill" aria-label="Close summary" onClick={() => onClose()}>
          <V2Icon name="x" size={13} />
        </IconButton>
      </div>
      <Section label={checkout ? "Changes" : "Thread"} first>
        <Row
          icon={checkout ? "branch" : "repo"}
          label={
            [thread.repository?.name ?? checkout?.split("/").at(-1), thread.branch]
              .filter(Boolean)
              .join(" · ") || "No repository"
          }
          onOpen={checkout ? onOpenChanges : undefined}
        />
      </Section>

      {agents.length > 0 && (
        <Section
          label="Subagents"
          figure={agentCounts(agents)}
          details={
            <div {...stylex.props(styles.rows)}>
              {agents.map((agent) => (
                <Row
                  key={agent.id}
                  icon="sparkle"
                  label={agent.call.title}
                  detail={agentState(agent)}
                  current={agent.id === activeAgent}
                  onOpen={() => onOpenAgent(agent.id)}
                />
              ))}
            </div>
          }
        />
      )}

      {ownReviews.length > 0 && (
        <Section label="Reviews">
          {ownReviews.map((review) => (
            <Row
              key={review.id}
              icon="review"
              label={review.title}
              detail={
                review.changes && (
                  <>
                    <span {...stylex.props(lineCounts.added)}>
                      +{review.changes.additions.toLocaleString()}
                    </span>{" "}
                    <span {...stylex.props(lineCounts.removed)}>
                      −{review.changes.deletions.toLocaleString()}
                    </span>
                  </>
                )
              }
              unread={review.unread}
              current={several && review.id === activeReviewId}
              onOpen={() => onOpenReview(review.id)}
            />
          ))}
        </Section>
      )}

      {pulls.length > 0 && (
        <Section label="Pull requests">
          {pulls.map((pull) => (
            <Row
              key={pull.url}
              icon={pull.icon}
              label={pull.title}
              detail={pull.detail}
              onOpen={() => {
                onOpenPull(pull.url);
              }}
            />
          ))}
        </Section>
      )}

      <Section label="Agent">
        <Row
          icon="sparkle"
          label={agent}
          detail={working ? "Working" : ownedState ? "Ready" : "Not running"}
        />
      </Section>

      {spend && (
        <Section
          label="Spend"
          figure={dollars(spend.spend.total)}
          details={<SpendDetails usage={spend} />}
        />
      )}

      {context && (
        <Section
          label="Context"
          // Folded, one line says it; open, the summary under it does.
          // oxlint-disable-next-line react/no-unstable-nested-components -- a render prop that takes the open state, not a component.
          figure={(open) => !open && <ContextMeter context={context} />}
          details={
            <ContextDetails
              context={context}
              breakdown={breakdown}
              working={working}
              compact={compact}
            />
          }
        />
      )}
    </section>
  );
}

/** The sections that the reader opened, by label: as the reader left them, in
 * any thread, while the window lasts. */
const opened = new Map<string, boolean>();

/**
 * A section of the rail: its label, and its rows under it. With `details`,
 * the label is a button that opens them under the section, and the section
 * starts closed.
 */
function Section({
  label,
  first = false,
  figure,
  details,
  children,
}: {
  label: string;
  /** The rail's first section: no line over it. */
  first?: boolean;
  /** At the label's end: a total, or what the section says while it is closed. */
  figure?: ReactNode | ((open: boolean) => ReactNode);
  details?: ReactNode;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(() => opened.get(label) ?? false);
  const body = useId();
  const end = typeof figure === "function" ? figure(open) : figure;
  return (
    <section aria-label={label} {...stylex.props(styles.section, first && styles.sectionFirst)}>
      <div {...stylex.props(styles.head)}>
        {details ? (
          <Button
            variant="ghost"
            pill
            aria-expanded={open}
            aria-controls={body}
            xstyle={styles.fold}
            onClick={() => {
              opened.set(label, !open);
              setOpen(!open);
            }}
          >
            <span>{label}</span>
            <V2Icon
              name="chevron"
              size={12}
              xstyle={[styles.chevron, !open && styles.chevronFolded]}
            />
          </Button>
        ) : (
          <span {...stylex.props(styles.label)}>{label}</span>
        )}
        {end && <span {...stylex.props(text.num, styles.figure)}>{end}</span>}
      </div>
      {children && <div {...stylex.props(styles.rows)}>{children}</div>}
      {details && open && (
        <div id={body} {...stylex.props(styles.details)}>
          {details}
        </div>
      )}
    </section>
  );
}

/** A row of a section: an icon and a name. With `onOpen` it is a button. */
function Row({
  icon,
  label,
  detail,
  unread = false,
  current = false,
  onOpen,
}: {
  icon: V2IconName;
  label: string;
  /** At the row's end, such as whether the agent runs. */
  detail?: ReactNode;
  /** A review whose latest version the reader has not opened: a dot. */
  unread?: boolean;
  /** The one on screen, among several. */
  current?: boolean;
  onOpen?: () => void;
}) {
  const body = (
    <>
      <V2Icon name={icon} size={16} xstyle={styles.rowIcon} />
      <span {...stylex.props(text.truncate, styles.rowLabel)}>{label}</span>
      {detail && <span {...stylex.props(text.truncate, text.num, styles.rowDetail)}>{detail}</span>}
      {unread && (
        <span
          role="img"
          aria-label="Not opened yet"
          {...stylex.props(styles.unread, !!detail && styles.unreadAfter)}
        />
      )}
    </>
  );
  if (onOpen)
    return (
      <Button
        variant="ghost"
        {...clippedTooltip(label)}
        aria-current={current || undefined}
        xstyle={[styles.row, styles.rowAction, current && styles.rowCurrent]}
        onClick={onOpen}
      >
        {body}
      </Button>
    );
  return (
    <div {...clippedTooltip(label)} {...stylex.props(styles.row)}>
      {body}
    </div>
  );
}

const narrow = "@container (max-width: 920px)";
const styles = stylex.create({
  title: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    fontSize: 14,
    fontWeight: 550,
    color: tokens.text,
    marginInlineEnd: -6,
  },
  root: {
    position: { default: "relative", [narrow]: "absolute" },
    insetInlineEnd: { default: "auto", [narrow]: 8 },
    top: { default: "auto", [narrow]: 8 },
    zIndex: { default: "auto", [narrow]: 20 },
    width: "min(284px, calc(100% - 16px))",
    maxHeight: { default: "100%", [narrow]: "calc(100% - 16px)" },
    paddingInline: 16,
    paddingBlock: 10,
    outline: "none",
    overflowY: "auto",
    overscrollBehavior: "contain",
    borderRadius: { default: 0, [narrow]: radius.lg },
    backgroundColor: { default: "transparent", [narrow]: tokens.menu },
    boxShadow: { default: "none", [narrow]: tokens.shadowPop },
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    fontFamily: font.ui,
  },
  section: {
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    gap: 4,
    paddingBlock: 12,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  sectionFirst: { borderTopWidth: 0 },
  head: { display: "flex", alignItems: "center", gap: 6, minHeight: 26 },
  label: { color: tokens.text, fontSize: 12.5, fontWeight: 500 },
  // The label as a button: its words stay on the section's edge.
  fold: {
    gap: 4,
    marginInlineStart: -6,
    paddingInline: 6,
    color: tokens.text,
  },
  chevron: {
    color: tokens.faint,
    transform: "rotate(0deg)",
    transitionProperty: "transform",
    transitionDuration: "160ms",
    transitionTimingFunction: ease.out,
  },
  chevronFolded: { transform: "rotate(-90deg)" },
  figure: {
    display: "inline-flex",
    alignItems: "center",
    textAlign: "right",
    gap: 8,
    marginInlineStart: "auto",
    color: tokens.muted,
    fontSize: 12.5,
  },
  // Rows reach 8px past the section, so that their text lines up with its label.
  rows: { display: "flex", flexDirection: "column", gap: 1, marginInline: -8 },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 10,
    minWidth: 0,
    height: 30,
    paddingBlock: 0,
    paddingInline: 8,
    borderRadius: radius.sm,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    fontWeight: 400,
    textAlign: "left",
  },
  // A row is too wide to shrink under a press.
  rowAction: { transform: "none" },
  rowCurrent: {
    backgroundColor: { default: tokens.fill, ":hover": tokens.fillStrong },
    boxShadow: `inset 2px 0 0 ${tokens.accent}`,
  },
  rowIcon: { color: tokens.muted },
  rowLabel: { flexShrink: 1, minWidth: 0 },
  rowDetail: {
    marginInlineStart: "auto",
    flexShrink: 0,
    maxWidth: "50%",
    color: tokens.faint,
    fontSize: 12,
  },
  unread: {
    flexGrow: 0,
    flexShrink: 0,
    width: 7,
    height: 7,
    marginInlineStart: "auto",
    borderRadius: "50%",
    backgroundColor: tokens.accent,
  },
  // After a detail, which takes the row's free room.
  unreadAfter: { marginInlineStart: 6 },
  details: { display: "flex", flexDirection: "column", gap: 10, minWidth: 0, paddingTop: 4 },
});
