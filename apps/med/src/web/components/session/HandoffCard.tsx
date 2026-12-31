import { reviewAddress } from "../../../shared/review-link";
import * as stylex from "@stylexjs/stylex";
import { createContext, useContext } from "react";
import { tokens, ui } from "../../theme.stylex";
import { MedMark } from "../ReviewHeader";
import { medHandoffArgs, type ToolItem } from "./thread-model";

/** The review that the session hands off, and how to open it and any other
 * review in Med by id. */
export const HandoffContext = createContext<Handoff | null>(null);
export type Handoff = {
  title?: string;
  open?(): void;
  id?: string;
  /** Titles of reviews belonging to this thread, by id. */
  ownTitles?: ReadonlyMap<string, string>;
  /** Titles of all known reviews (and open threads) across Med, by id. */
  titles?: ReadonlyMap<string, string>;
  openReview?(id: string): void;
};

/** Explicit "open the Review pane for this review ID" intent across workspace
 * navigation or controller swaps (expires automatically if unused). */
let pendingOpenReview: { id: string; until: number } | null = null;
export function requestOpenReviewPane(id: string) {
  pendingOpenReview = { id, until: Date.now() + 10_000 };
}
export function consumePendingReviewPane(id: string | undefined): boolean {
  if (!id || !pendingOpenReview) return false;
  if (Date.now() >= pendingOpenReview.until) {
    pendingOpenReview = null;
    return false;
  }
  if (pendingOpenReview.id !== id) return false;
  pendingOpenReview = null;
  return true;
}

const REVIEW_ID_IN_TEXT = /(\/(?:review\/r_[a-f0-9]{24}|r\/[\w-]{16}))(?:[/?#)\s"']|$)/;
const TITLE_FLAG = /(?:^|\s)--title(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/;

/** Extracts the specific review ID (from tool output) and `--title` (from command)
 * for a `med review create|update` tool call so each card identifies its own review. */
function handoffCallInfo(call: ToolItem["call"]): { id?: string; title?: string } {
  const input = call.rawInput as { command?: unknown } | undefined;
  const cmd = typeof input?.command === "string" ? input.command : "";
  const args = medHandoffArgs(cmd) ?? "";
  const titleMatch = TITLE_FLAG.exec(args);
  const title = (titleMatch?.[1] ?? titleMatch?.[2] ?? titleMatch?.[3])?.trim() || undefined;
  let id: string | undefined;
  for (const part of call.content) {
    if (part.type !== "content" || part.content.type !== "text") continue;
    const match = REVIEW_ID_IN_TEXT.exec(part.content.text);
    if (match?.[1]) {
      id = reviewAddress(match[1]);
      break;
    }
  }
  return { ...(id ? { id } : {}), ...(title ? { title } : {}) };
}

/**
 * A hand-off in the conversation: the agent's `med review create` as one card
 * with the review's mark, which opens that specific review. One still being
 * written is a dashed card that shimmers.
 */
export function HandoffCard({ item }: { item: ToolItem }) {
  const review = useContext(HandoffContext);
  const writing = item.call.status === "pending" || item.call.status === "in_progress";
  const { id: callId, title: cmdTitle } = handoffCallInfo(item.call);
  const resolvedTitle = writing
    ? (cmdTitle ?? review?.title ?? "Review")
    : ((callId
        ? review?.id === callId
          ? review.title
          : review?.titles?.get(callId)
        : undefined) ??
      cmdTitle ??
      (!callId ? review?.title : undefined) ??
      "Review");
  const onOpen = writing ? undefined : callId ? () => openMedReview(callId, review) : review?.open;
  return (
    <ReviewCard
      title={resolvedTitle}
      meta={writing ? "Handing off a review…" : "Review handed off"}
      writing={writing}
      onOpen={onOpen}
      label={writing ? `Handing off ${resolvedTitle}` : `Open the review: ${resolvedTitle}`}
    />
  );
}

const SAVED_REVIEW_ID = /^r_[a-f0-9]{24}$/i;

/** The ID of a review of this Med's that a link names, as `med review create`
 * prints it: on this page's origin, on this machine at this page's port, or any
 * loopback URL naming a Med review ID (`r_<24 hex>`). */
export function medReviewId(href: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href, location.href);
  } catch {
    return undefined;
  }
  const id = reviewAddress(url.pathname);
  if (!id) return undefined;
  const local = /^(?:127\.0\.0\.1|localhost|\[::1\])$/i;
  const ours =
    url.origin === location.origin ||
    (local.test(url.hostname) &&
      (SAVED_REVIEW_ID.test(id) || (local.test(location.hostname) && url.port === location.port)));
  return ours ? id : undefined;
}

/** Opens a review of this Med's in its workspace, as its address does. */
export function openMedReview(id: string, context?: Handoff | null) {
  if (context?.id === id && context.open) return context.open();
  if (
    context?.openReview &&
    (context.ownTitles?.has(id) || (!context.ownTitles && context.titles?.has(id)))
  )
    return context.openReview(id);
  requestOpenReviewPane(id);
  history.pushState(null, "", `/review/${encodeURIComponent(id)}`);
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
}

/**
 * A link to a review of Med's in a reply, such as the agent's "Review changes
 * here" after a hand-off: the review's card, which opens it in Med. Outside
 * a host's window, as with `med review` alone, it opens in a new tab.
 */
export function ReviewLinkCard({ id, href, text }: { id: string; href: string; text: string }) {
  const review = useContext(HandoffContext);
  const own = review?.id === id;
  const title = (own ? review?.title : undefined) ?? review?.titles?.get(id) ?? text;
  const open = review
    ? () => openMedReview(id, review)
    : () => window.open(href, "_blank", "noopener,noreferrer");
  return (
    <ReviewCard
      title={title}
      meta={review ? "Review in Med" : "Review in Med · new tab"}
      onOpen={open}
      label={`Open the review: ${title}`}
    />
  );
}

function ReviewCard({
  title,
  meta,
  writing = false,
  onOpen,
  label,
}: {
  title: string;
  meta: string;
  writing?: boolean;
  onOpen?(): void;
  label: string;
}) {
  return (
    <button
      type="button"
      data-handoff=""
      disabled={writing || !onOpen}
      onClick={() => onOpen?.()}
      aria-label={label}
      {...stylex.props(ui.pressable, styles.card, writing && styles.writing)}
    >
      <MedMark size={16} />
      <span {...stylex.props(styles.text)}>
        <span {...stylex.props(styles.title)}>{title}</span>
        <span {...stylex.props(styles.meta)}>{meta}</span>
      </span>
      {!writing && onOpen && <span {...stylex.props(styles.open)}>Open</span>}
    </button>
  );
}

// A light that sweeps across the card while it is written: a layer twice the
// card's width that moves by a card, a transform, so it costs no paint.
const sweep = stylex.keyframes({
  from: { transform: "translateX(-50%)" },
  to: { transform: "translateX(50%)" },
});

const styles = stylex.create({
  card: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    // Its icon keeps to the thread's edge; the card reaches 10 pixels past.
    width: "calc(100% + 20px)",
    maxWidth: 440,
    boxSizing: "border-box",
    marginBlock: 6,
    marginInline: -10,
    paddingBlock: 10,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    borderRadius: `calc(10px * ${tokens.round})`,
    backgroundColor: { default: tokens.raised, ":hover": tokens.fill },
    color: tokens.text,
    fontFamily: tokens.ui,
    textAlign: "start",
    cursor: { default: "pointer", ":disabled": "default" },
    outline: {
      default: "none",
      ":focus-visible": `2px solid ${tokens.accentLine}`,
    },
  },
  writing: {
    position: "relative",
    overflow: "hidden",
    isolation: "isolate",
    borderStyle: "dashed",
    backgroundColor: tokens.canvas,
    "::before": {
      content: '""',
      display: { default: "block", "@media (prefers-reduced-motion: reduce)": "none" },
      position: "absolute",
      top: 0,
      bottom: 0,
      left: 0,
      width: "200%",
      zIndex: -1,
      pointerEvents: "none",
      backgroundImage: `linear-gradient(90deg, transparent, ${tokens.fill}, transparent)`,
      animationName: sweep,
      animationDuration: "1.6s",
      animationIterationCount: "infinite",
      animationTimingFunction: "linear",
    },
  },
  text: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    flex: "1",
    minWidth: 0,
  },
  title: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: 13.5,
    fontWeight: 500,
  },
  meta: { color: tokens.muted, fontSize: 12 },
  open: {
    flexShrink: 0,
    color: tokens.accent,
    fontSize: 12.5,
    fontWeight: 500,
  },
});
