import { describe, expect, it } from "vite-plus/test";
import {
  closeTab,
  documentTarget,
  emptyWorkspace,
  openTab,
  reviewTarget,
  tabFor,
} from "@/v2/app/workspace-tabs";
import type { Thread } from "@/shared/threads";
const thread: Thread = {
  id: "t",
  kind: "session",
  title: "Morning",
  createdAt: "2026-12-05T00:00:00Z",
  updatedAt: 1,
  agent: "claude",
  state: "idle",
  reviews: [],
};
const pull = "https://github.com/example/tide/pull/42";
const snap = (id: string) => ({
  id,
  title: "Local time",
  createdAt: thread.createdAt,
  updatedAt: 2,
  pullRequest: { number: 42, url: pull },
  fromPull: true,
});
const file = (repo: string, oid?: string, line?: number) =>
  tabFor(
    thread,
    documentTarget({
      label: "Tide",
      path: "src/stations.ts",
      line,
      source: oid ? { kind: "commit", repo, oid } : { kind: "worktree", repo },
    }),
  );

describe("workspace tabs", () => {
  it("keeps a reading position on reuse, and lets a specific line override it", () => {
    const one = file("/a");
    one.place.remember(330);
    const tabs = openTab(emptyWorkspace, one);
    expect(openTab(tabs, file("/a")).tabs).toEqual([one]);
    const jump = openTab(tabs, file("/a", undefined, 42));
    expect(jump.tabs).toHaveLength(1);
    expect(jump.tabs[0]?.place.top).toBeUndefined();
    expect(jump.tabs[0]?.revision).toBe(1);
  });
  it("keeps two revisions and two working copies distinct", () => {
    const docs = [file("/a"), file("/b"), file("/a", "1".repeat(40)), file("/a", "2".repeat(40))];
    const all = docs.reduce(openTab, emptyWorkspace);
    expect(all.tabs).toHaveLength(4);
    const closed = closeTab(all, docs[1]!.id);
    expect(closed.selected).toBe(all.selected);
    expect(closeTab(closed, all.selected).selected).toBe(docs[2]!.id);
  });
  it("uses one tab for a vault file from either picker", () => {
    const fromFiles = documentTarget({
      source: { kind: "vault", id: "notes" },
      label: "Harbour",
      path: "Log.md",
    });
    const note = tabFor(thread, {
      kind: "note",
      note: { vaultId: "notes", vaultName: "Harbour", path: "Log.md" },
    });
    const state = openTab(openTab(emptyWorkspace, tabFor(thread, fromFiles)), note);
    expect(state.tabs).toHaveLength(1);
    expect(closeTab(state, note.id)).toBe(emptyWorkspace);
  });
  it("upgrades a link to its saved pull request and honors explicit snapshot navigation", () => {
    let state = openTab(emptyWorkspace, tabFor(thread, reviewTarget(thread, undefined, pull)));
    for (const id of ["first", "latest"]) {
      const saved = { ...thread, reviews: [snap("latest"), snap("first")] };
      state = openTab(state, tabFor(saved, reviewTarget(saved, id, pull)));
      expect(state.tabs).toHaveLength(1);
      expect(state.tabs[0]?.target).toMatchObject({ reviewId: id, pull });
      const snapshot = tabFor(saved, reviewTarget(saved, id));
      expect(openTab(state, snapshot).tabs).toHaveLength(2);
    }
  });
  it("opens separately captured reviews even when the titles match", () => {
    const saved = {
      ...thread,
      reviews: ["a", "b"].map((id) => ({ ...snap(id), fromPull: false })),
    };
    const docs = saved.reviews.map((r) => tabFor(saved, reviewTarget(saved, r.id)));
    expect(docs.reduce(openTab, emptyWorkspace).tabs).toHaveLength(2);
  });
});
