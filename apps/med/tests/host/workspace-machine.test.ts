import { describe, expect, test } from "vite-plus/test";
import {
  effectiveCheckout,
  isApartFromReview,
  sameCheckout,
  stepThreadFindIndex,
  transitionWorkspace,
  type CheckoutRef,
  type SecondaryPage,
  type WorkspaceEvent,
  type WorkspaceUiState,
} from "../../src/web/data/workspace-machine";

const REPO_A: CheckoutRef = { repositoryId: "repo-a", path: "/repos/a", branch: "feat/a" };
const REPO_B: CheckoutRef = { repositoryId: "repo-b", path: "/repos/b", branch: "main" };
const REPO_A_MAIN: CheckoutRef = { repositoryId: "repo-a", path: "/repos/a", branch: "main" };

function collectInvariantViolations(state: WorkspaceUiState): string[] {
  const violations: string[] = [];
  if (state.threadLayout && !(state.sessionOpen || state.secondaryOpen)) {
    violations.push("blank screen: both sessionOpen and secondaryOpen are false");
  }
  if ((state.origin || state.reviewCheckout) && !effectiveCheckout(state)) {
    violations.push("missing effectiveCheckout");
  }
  return violations;
}

describe("workspace-machine deterministic model checks", () => {
  test("exhaustive BFS over reachable thread workspace states preserves every invariant", () => {
    const start: WorkspaceUiState = {
      threadLayout: true,
      secondaryOpen: false,
      sessionOpen: true,
      secondaryPage: "changes",
      origin: REPO_A,
      reviewCheckout: REPO_A,
      epoch: 0,
    };

    const pages: SecondaryPage[] = ["review", "changes", "commit", "files", "dashboard"];
    const eventsFor = (state: WorkspaceUiState): WorkspaceEvent[] => [
      ...pages.map((page): WorkspaceEvent => ({ type: "clickPageIcon", page })),
      ...pages.map((page): WorkspaceEvent => ({ type: "shortcutPage", page })),
      { type: "toggleSecondary" },
      { type: "openDashboard", path: "/dashboards/personal/health" },
      { type: "selectCheckout", checkout: REPO_B, openChanges: true },
      { type: "selectCheckout", checkout: REPO_A_MAIN, openChanges: true },
      { type: "returnToReviewCheckout" },
      { type: "asyncCheckoutResolved", epoch: Math.max(0, state.epoch - 1), checkout: REPO_A },
      { type: "reloadPersisted" },
    ];

    const keyOf = (s: WorkspaceUiState) =>
      JSON.stringify([
        s.secondaryOpen,
        s.sessionOpen,
        s.secondaryPage,
        s.dashboardPath ?? "",
        s.chosenCheckout?.repositoryId ?? "",
        s.chosenCheckout?.branch ?? "",
      ]);

    const visited = new Set<string>([keyOf(start)]);
    const queue: WorkspaceUiState[] = [start];
    const violations: string[] = [];
    let transitions = 0;

    while (queue.length > 0 && transitions < 2000) {
      const state = queue.shift()!;
      violations.push(...collectInvariantViolations(state));

      for (const event of eventsFor(state)) {
        const next = transitionWorkspace(state, event);
        transitions++;
        violations.push(...collectInvariantViolations(next));

        // Invariant: Clicking Review/Changes/Dashboard/Files MUST NEVER mutate effectiveCheckout.
        if (
          (event.type === "clickPageIcon" ||
            event.type === "shortcutPage" ||
            event.type === "toggleSecondary" ||
            event.type === "openDashboard") &&
          !sameCheckout(effectiveCheckout(next), effectiveCheckout(state))
        ) {
          violations.push(`${event.type} mutated effectiveCheckout`);
        }

        // Invariant: Shortcut on closed secondary sidebar MUST open to the requested page.
        if (
          event.type === "shortcutPage" &&
          !state.secondaryOpen &&
          (!next.secondaryOpen || next.secondaryPage !== event.page)
        ) {
          violations.push(`shortcutPage(${event.page}) stalled on closed sidebar`);
        }

        // Invariant: Clicking active icon in threadLayout MUST close secondary & keep session open.
        if (
          event.type === "clickPageIcon" &&
          state.secondaryOpen &&
          state.secondaryPage === event.page &&
          (next.secondaryOpen || !next.sessionOpen)
        ) {
          violations.push(`clickPageIcon(${event.page}) failed to close cleanly`);
        }

        // Invariant: Stale async resolution MUST be a strict no-op.
        if (
          event.type === "asyncCheckoutResolved" &&
          event.epoch !== state.epoch &&
          JSON.stringify(next) !== JSON.stringify(state)
        ) {
          violations.push("stale asyncCheckoutResolved mutated state");
        }

        // Invariant: Reloading persisted state MUST NOT lose chosenCheckout.
        if (
          event.type === "reloadPersisted" &&
          !sameCheckout(effectiveCheckout(next), effectiveCheckout(state))
        ) {
          violations.push("reloadPersisted lost effectiveCheckout");
        }

        const key = keyOf(next);
        if (!visited.has(key)) {
          visited.add(key);
          queue.push(next);
        }
      }
    }

    expect(violations).toEqual([]);
    expect(visited.size).toBeGreaterThan(20);
    expect(transitions).toBeGreaterThan(200);
  });

  test("switching repo -> clicking Review -> clicking Changes never snaps back to old branch", () => {
    let s: WorkspaceUiState = {
      threadLayout: true,
      secondaryOpen: false,
      sessionOpen: true,
      secondaryPage: "changes",
      origin: REPO_A,
      reviewCheckout: REPO_A,
      epoch: 0,
    };

    // 1. User switches to Repo B
    s = transitionWorkspace(s, { type: "selectCheckout", checkout: REPO_B, openChanges: true });
    expect(effectiveCheckout(s)).toEqual(REPO_B);
    expect(isApartFromReview(s)).toBe(true);
    expect(s.secondaryPage).toBe("changes");

    // 2. User clicks Review tab -> stays on Repo B (does NOT teleport back to Repo A!)
    s = transitionWorkspace(s, { type: "clickPageIcon", page: "review" });
    expect(s.secondaryPage).toBe("review");
    expect(effectiveCheckout(s)).toEqual(REPO_B);
    expect(isApartFromReview(s)).toBe(true);

    // 3. User clicks Changes tab -> still on Repo B!
    s = transitionWorkspace(s, { type: "clickPageIcon", page: "changes" });
    expect(s.secondaryPage).toBe("changes");
    expect(effectiveCheckout(s)).toEqual(REPO_B);

    // 4. User returns later after reload/eviction -> still on Repo B!
    s = transitionWorkspace(s, { type: "reloadPersisted" });
    expect(effectiveCheckout(s)).toEqual(REPO_B);

    // 5. Explicit return to review checkout switches back to Repo A
    s = transitionWorkspace(s, { type: "returnToReviewCheckout" });
    expect(effectiveCheckout(s)).toEqual(REPO_A);
    expect(isApartFromReview(s)).toBe(false);
  });

  test("stepThreadFindIndex searches backwards from bottom by default", () => {
    expect(stepThreadFindIndex(-1, 0, "initial")).toBe(-1);
    expect(stepThreadFindIndex(-1, 5, "initial")).toBe(4);
    expect(stepThreadFindIndex(4, 5, "older")).toBe(3);
    expect(stepThreadFindIndex(0, 5, "older")).toBe(4);
    expect(stepThreadFindIndex(4, 5, "newer")).toBe(0);
    expect(stepThreadFindIndex(2, 5, "newer")).toBe(3);
    expect(stepThreadFindIndex(2, 5, "stay")).toBe(2);
    expect(stepThreadFindIndex(9, 5, "stay")).toBe(4);
  });
});
