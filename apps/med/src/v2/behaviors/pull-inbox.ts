// What a row of the Pull requests page says without words: the state of its
// review, and its checks and conflicts, each with a tone. Classic Med's
// PullRequestsPage, as data. No React or DOM.

export type PullTone = "good" | "bad" | "ask" | "wait";

/** The fields of a row of the inbox that its signs read. */
export interface PullRowLike {
  readonly draft: boolean;
  readonly review: "approved" | "changes-requested" | "required" | "none";
  readonly checks: "pass" | "fail" | "pending" | "none";
  readonly conflicts: boolean;
  readonly why?: string;
}

/** What the reviewers say, as the row's mark. */
export function pullState(row: PullRowLike): {
  icon: "pr-draft" | "pr-approved" | "pr" | "pr-in-review";
  label: string;
  tone?: PullTone;
} {
  if (row.draft) return { icon: "pr-draft", label: "Draft" };
  if (row.review === "approved") return { icon: "pr-approved", label: "Approved", tone: "good" };
  if (row.review === "changes-requested")
    return { icon: "pr", label: "Changes requested", tone: "bad" };
  if (row.review === "required") return { icon: "pr-in-review", label: "In review" };
  return { icon: "pr", label: "Open" };
}

/** Checks and conflicts, as marks at the row's end. */
export function pullSigns(row: PullRowLike) {
  const signs: {
    icon: "conflict" | "checks-pass" | "checks-fail" | "checks-running";
    label: string;
    tone: PullTone;
  }[] = [];
  if (row.conflicts)
    signs.push({ icon: "conflict", label: "Conflicts with its base", tone: "bad" });
  if (row.checks === "pass")
    signs.push({ icon: "checks-pass", label: "Checks pass", tone: "good" });
  else if (row.checks === "fail")
    signs.push({ icon: "checks-fail", label: "Checks failing", tone: "bad" });
  else if (row.checks === "pending")
    signs.push({ icon: "checks-running", label: "Checks running", tone: "wait" });
  return signs;
}

/** Why a row waits on you, in its tone: a review request asks, the rest is a fault. */
export const whyTone = (why: string): PullTone => (why.startsWith("review") ? "ask" : "bad");

/** What a key does in the list: move the selection, or act on the selected row. */
export type PullKeyAction =
  | { kind: "move"; to: number }
  | { kind: "act"; how: "open" | "review" | "github" }
  | null;

/**
 * The list's keys: ↑ ↓ (and k j) move; Enter or Space opens, ⌘Enter reviews
 * with an agent, ⌥Enter shows GitHub. A letter with ⌘, ⌃ or ⌥ is not the
 * list's: ⌘K is the palette's.
 */
export function pullKey(
  key: { key: string; altKey: boolean; metaKey: boolean; ctrlKey: boolean },
  selected: number,
  count: number,
  canReview: boolean,
): PullKeyAction {
  const plain = !key.altKey && !key.metaKey && !key.ctrlKey;
  const down = key.key === "ArrowDown" || (plain && key.key === "j");
  const up = key.key === "ArrowUp" || (plain && key.key === "k");
  if (down || up)
    return { kind: "move", to: Math.max(0, Math.min(count - 1, selected + (down ? 1 : -1))) };
  if (key.key === " " && plain) return { kind: "act", how: "open" };
  if (key.key !== "Enter") return null;
  if (key.altKey) return { kind: "act", how: "github" };
  if ((key.metaKey || key.ctrlKey) && canReview) return { kind: "act", how: "review" };
  return { kind: "act", how: "open" };
}

/**
 * The thread that shows a review that a pull request opened as, once the
 * window's list has it. With an agent, the agent's session takes the review
 * as its thread's: the review's own row (its ID) is not that thread, and goes.
 */
export function threadOfOpenedReview(
  threads: readonly { id: string; reviews: readonly { id: string }[] }[],
  reviewId: string,
  withAgent: boolean,
) {
  return threads.find(
    (thread) =>
      (withAgent ? thread.id !== reviewId : true) &&
      (thread.id === reviewId || thread.reviews.some((review) => review.id === reviewId)),
  )?.id;
}
