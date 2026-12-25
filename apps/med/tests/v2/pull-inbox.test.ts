import { describe, expect, it } from "vite-plus/test";
import { pageOfPath } from "@/v2/behaviors/main-mode";
import {
  pullKey,
  pullSigns,
  pullState,
  threadOfOpenedReview,
  whyTone,
  type PullRowLike,
} from "@/v2/behaviors/pull-inbox";

// The Pull requests page's rows and keys, as classic Med's page has them.

const row = (overrides: Partial<PullRowLike> = {}): PullRowLike => ({
  draft: false,
  review: "none",
  checks: "none",
  conflicts: false,
  ...overrides,
});

describe("v2 pull requests page", () => {
  it("is a page at /v2/pulls", () => {
    expect(pageOfPath("/v2/pulls")).toBe("pulls");
  });

  it("marks a row by its review: a draft first, then the reviewers' say", () => {
    expect(pullState(row({ draft: true, review: "approved" })).label).toBe("Draft");
    expect(pullState(row({ review: "approved" }))).toMatchObject({
      label: "Approved",
      tone: "good",
    });
    expect(pullState(row({ review: "changes-requested" }))).toMatchObject({ tone: "bad" });
    expect(pullState(row({ review: "required" })).label).toBe("In review");
    expect(pullState(row()).label).toBe("Open");
  });

  it("signs a conflict and the checks, each in its tone", () => {
    expect(pullSigns(row({ conflicts: true, checks: "fail" })).map((sign) => sign.tone)).toEqual([
      "bad",
      "bad",
    ]);
    expect(pullSigns(row({ checks: "pending" }))[0]?.label).toBe("Checks running");
    expect(pullSigns(row())).toEqual([]);
    expect(whyTone("review requested of ada-park/maintainers")).toBe("ask");
    expect(whyTone("checks failing")).toBe("bad");
  });

  it("moves with the arrows and j k, and acts with Enter", () => {
    const key = (name: string, mods: { alt?: boolean; meta?: boolean } = {}) => ({
      key: name,
      altKey: !!mods.alt,
      metaKey: !!mods.meta,
      ctrlKey: false,
    });
    expect(pullKey(key("ArrowDown"), 0, 3, true)).toEqual({ kind: "move", to: 1 });
    expect(pullKey(key("j"), 2, 3, true)).toEqual({ kind: "move", to: 2 });
    expect(pullKey(key("k"), 0, 3, true)).toEqual({ kind: "move", to: 0 });
    expect(pullKey(key("Enter"), 0, 3, true)).toEqual({ kind: "act", how: "open" });
    expect(pullKey(key("Enter", { meta: true }), 0, 3, true)).toEqual({
      kind: "act",
      how: "review",
    });
    // No agent to review with: ⌘↵ opens it.
    expect(pullKey(key("Enter", { meta: true }), 0, 3, false)).toEqual({
      kind: "act",
      how: "open",
    });
    expect(pullKey(key("Enter", { alt: true }), 0, 3, true)).toEqual({
      kind: "act",
      how: "github",
    });
    expect(pullKey(key("x"), 0, 3, true)).toBeNull();
    // ⌘K is the palette's, not a move up.
    expect(pullKey(key("k", { meta: true }), 1, 3, true)).toBeNull();
    expect(pullKey(key(" "), 1, 3, true)).toEqual({ kind: "act", how: "open" });
  });
});

describe("v2 pull request opened as a review", () => {
  const review = "r_000000000000000000000024";
  it("shows the review's own thread, once the list has it", () => {
    expect(threadOfOpenedReview([], review, false)).toBeUndefined();
    expect(threadOfOpenedReview([{ id: review, reviews: [{ id: review }] }], review, false)).toBe(
      review,
    );
  });

  it("with an agent, waits for the session's thread that takes the review", () => {
    // The list has not caught up: the review's own row is not the thread.
    expect(
      threadOfOpenedReview([{ id: review, reviews: [{ id: review }] }], review, true),
    ).toBeUndefined();
    expect(
      threadOfOpenedReview(
        [
          { id: review, reviews: [{ id: review }] },
          { id: "claude-1", reviews: [{ id: review }] },
        ],
        review,
        true,
      ),
    ).toBe("claude-1");
  });
});
