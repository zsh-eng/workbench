// Pure finite state machine for Med's secondary sidebar, Dashboard panel,
// and checkout vs. saved-review navigation. Keeping transitions pure lets us
// model-check every interaction path deterministically.

export type SecondaryPage = "review" | "changes" | "commit" | "pull" | "files" | "dashboard";

export interface CheckoutRef {
  repositoryId: string;
  path: string;
  branch?: string;
}

export interface WorkspaceUiState {
  /** Thread/pull workspace (session is primary, secondary sidebar holds review/changes/files/dashboard). */
  threadLayout: boolean;
  /** Whether the secondary sidebar ("review" pane) is currently open. */
  secondaryOpen: boolean;
  /** Whether the session pane is currently open (relevant in threadLayout). */
  sessionOpen: boolean;
  /** Active page inside the secondary sidebar. */
  secondaryPage: SecondaryPage;
  /** Selected dashboard address shown when secondaryPage === "dashboard". */
  dashboardPath?: string;
  /** Workspace's initial checkout (thread checkout or repository root). */
  origin?: CheckoutRef;
  /** User's explicit checkout choice (set by switching repo or branch). */
  chosenCheckout?: CheckoutRef;
  /** Attached saved review's checkout, if the workspace has a saved review. */
  reviewCheckout?: CheckoutRef;
  /** Monotonic transition epoch incremented on every checkout-changing intent. */
  epoch: number;
}

export type WorkspaceEvent =
  | { type: "clickPageIcon"; page: SecondaryPage }
  | { type: "shortcutPage"; page: SecondaryPage }
  | { type: "toggleSecondary" }
  | { type: "openDashboard"; path?: string }
  | { type: "selectCheckout"; checkout: CheckoutRef; openChanges?: boolean }
  | { type: "returnToReviewCheckout" }
  | { type: "asyncCheckoutResolved"; epoch: number; checkout: CheckoutRef }
  | { type: "reloadPersisted" };

export function sameCheckout(a?: CheckoutRef, b?: CheckoutRef): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.repositoryId === b.repositoryId && a.path === b.path && (a.branch ?? "") === (b.branch ?? "")
  );
}

/** The checkout currently owned by the workspace (Changes, Commit, Files, and header). */
export function effectiveCheckout(state: WorkspaceUiState): CheckoutRef | undefined {
  return state.chosenCheckout ?? state.reviewCheckout ?? state.origin;
}

/** True when the user explicitly switched to a checkout different from the attached saved review. */
export function isApartFromReview(state: WorkspaceUiState): boolean {
  if (!state.chosenCheckout || !state.reviewCheckout) return false;
  return !sameCheckout(state.chosenCheckout, state.reviewCheckout);
}

/** Pure transition function for workspace checkout & secondary sidebar interactions. */
export function transitionWorkspace(
  state: WorkspaceUiState,
  event: WorkspaceEvent,
): WorkspaceUiState {
  switch (event.type) {
    case "clickPageIcon": {
      if (state.secondaryOpen && state.secondaryPage === event.page) {
        // In repository layout (no session pane), keep the main pane open.
        if (!state.threadLayout) return state;
        return {
          ...state,
          secondaryOpen: false,
          sessionOpen: true,
        };
      }
      return {
        ...state,
        secondaryOpen: true,
        secondaryPage: event.page,
      };
    }

    case "shortcutPage": {
      // Never stall when the secondary sidebar is closed, even if secondaryPage already matches.
      if (!state.secondaryOpen) {
        return {
          ...state,
          secondaryOpen: true,
          secondaryPage: event.page,
        };
      }
      if (state.secondaryPage !== event.page) {
        return {
          ...state,
          secondaryPage: event.page,
        };
      }
      return state;
    }

    case "toggleSecondary": {
      if (!state.threadLayout) return state;
      if (state.secondaryOpen) {
        return {
          ...state,
          secondaryOpen: false,
          sessionOpen: true,
        };
      }
      return {
        ...state,
        secondaryOpen: true,
      };
    }

    case "openDashboard": {
      return {
        ...state,
        secondaryOpen: true,
        secondaryPage: "dashboard",
        dashboardPath: event.path ?? state.dashboardPath,
      };
    }

    case "selectCheckout": {
      const sameAsReview =
        state.reviewCheckout !== undefined && sameCheckout(event.checkout, state.reviewCheckout);
      return {
        ...state,
        chosenCheckout: sameAsReview ? undefined : event.checkout,
        secondaryOpen: event.openChanges ? true : state.secondaryOpen,
        secondaryPage: event.openChanges ? "changes" : state.secondaryPage,
        epoch: state.epoch + 1,
      };
    }

    case "returnToReviewCheckout": {
      if (!state.reviewCheckout) return state;
      return {
        ...state,
        chosenCheckout: undefined,
        epoch: state.epoch + 1,
      };
    }

    case "asyncCheckoutResolved": {
      // Reject any stale async completion whose epoch has been superseded.
      if (event.epoch !== state.epoch) return state;
      return {
        ...state,
        origin: state.origin ?? event.checkout,
      };
    }

    case "reloadPersisted": {
      // Persisted state keeps chosenCheckout and dashboardPath so returning later never resets.
      return {
        ...state,
        sessionOpen: state.threadLayout ? true : false,
      };
    }
  }
}

/**
 * Pure helper for choosing the next active index in Thread Find.
 * Defaults to searching backwards from the bottom (newest match first).
 */
export function stepThreadFindIndex(
  current: number,
  total: number,
  intent: "initial" | "older" | "newer" | "stay",
): number {
  if (total <= 0) return -1;
  if (intent === "initial") return total - 1;
  if (intent === "older") return current < 0 ? total - 1 : (current - 1 + total) % total;
  if (intent === "newer") return current < 0 ? 0 : (current + 1) % total;
  return current >= 0 && current < total ? current : total - 1;
}
