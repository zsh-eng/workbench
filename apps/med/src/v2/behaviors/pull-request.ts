// What the pull request page draws: one pull request of a GitHub host, as `gh` gives it.

export interface PullRequestCheck {
  readonly id: string;
  readonly name: string;
  readonly status: "passed" | "failed" | "running" | "neutral";
  readonly duration?: string;
  readonly summary?: string;
  readonly logSnippet?: string;
}

export interface PullRequestCommit {
  readonly sha: string;
  readonly shortSha: string;
  readonly message: string;
  readonly author: string;
  readonly authoredAt: string;
  readonly filesChanged: number;
  readonly added: number;
  readonly removed: number;
}

export type PullRequestTimelineEvent =
  | {
      readonly id: string;
      readonly kind: "commits";
      readonly at: string;
      readonly commits: readonly PullRequestCommit[];
    }
  | {
      readonly id: string;
      readonly kind: "review";
      readonly at: string;
      readonly author: string;
      readonly verdict: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED";
      readonly body?: string;
    }
  | {
      readonly id: string;
      readonly kind: "comment";
      readonly at: string;
      readonly author: string;
      readonly authorAssociation?: string;
      readonly body: string;
    }
  | {
      readonly id: string;
      readonly kind: "force-push";
      readonly at: string;
      readonly actor: string;
      readonly beforeSha: string;
      readonly afterSha: string;
    };

export interface PullRequestDetail {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly state: "open" | "draft" | "merged" | "closed";
  readonly author: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly body: string;
  readonly added: number;
  readonly removed: number;
  readonly changedFiles: number;
  readonly mergeable: "mergeable" | "conflicting" | "blocked";
  readonly reviewers: readonly {
    readonly login: string;
    readonly state: "approved" | "changes" | "pending";
  }[];
  readonly checks: readonly PullRequestCheck[];
  readonly commits: readonly PullRequestCommit[];
  readonly timeline: readonly PullRequestTimelineEvent[];
}
