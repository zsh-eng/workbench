import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createThreadDrafts, readDrafts } from "@/v2/app/thread-drafts";

const id = "new/tide";
const draft = {
  prompt: "Check the tide.",
  repositoryId: "quay",
  preset: "claude",
  worktree: false,
  updatedAt: 10,
};

describe("local thread drafts", () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return items.size;
      },
      key: (i: number) => [...items.keys()][i] ?? null,
      getItem: (name: string) => items.get(name) ?? null,
      setItem: (name: string, value: string) => items.set(name, value),
      removeItem: (name: string) => items.delete(name),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("ignores a corrupt entry without losing a valid one", () => {
    localStorage.setItem("med:v2:thread-draft:new/broken", "{");
    localStorage.setItem("med:draft:other", JSON.stringify(draft));
    const a = createThreadDrafts();
    a.write(id, draft);
    expect(readDrafts()).toMatchObject([{ ...draft, page: id, saved: true }]);
    const pages = a.pages();
    a.write(id, { ...draft, prompt: "Add a line.\n " });
    expect(a.pages()).toBe(pages);
  });
  it("keeps the prompt available when storage is disabled", () => {
    vi.stubGlobal("localStorage", undefined);
    const a = createThreadDrafts();
    a.write(id, draft);
    expect(a.find(id)).toMatchObject({ ...draft, saved: false });
    expect(a.remove(id)).toBe("removed");
    expect(a.pages()).toEqual([]);
  });
  it("rejects a stale start before the storage event comes", () => {
    const a = createThreadDrafts();
    a.write(id, draft);
    const b = createThreadDrafts();
    a.remove(id);
    expect(b.canStart(b.find(id)!)).toBe(false);
    expect(b.find(id)).toBeUndefined();
  });
  it("a concurrent edit survives discard, and two edits keep both copies", () => {
    const a = createThreadDrafts();
    a.write(id, draft);
    const b = createThreadDrafts();
    b.write(id, { ...draft, prompt: "First change" });
    expect(a.remove(id)).toBe("changed");
    expect(a.find(id)?.prompt).toBe("First change");
    b.write(id, { ...draft, prompt: "Later change" });
    const other = a.write(id, { ...draft, prompt: "Local change" });
    expect(other).not.toBe(id);
    const reopened = createThreadDrafts();
    expect(reopened.find(id)?.prompt).toBe("Later change");
    expect(reopened.find(other)?.prompt).toBe("Local change");
  });
});
