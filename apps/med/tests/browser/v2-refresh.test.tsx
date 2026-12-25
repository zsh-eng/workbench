import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { useWorkingChanges } from "@/v2/app/use-working-changes";
import { cleanUp, frame, mount } from "./session-fixture";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  cleanUp();
});

function Changes({ version, repo }: { version: number; repo?: string }) {
  const state = useWorkingChanges(true, "changes", repo, version);
  return state.changesError ?? state.changesFiles[0]?.path ?? "empty";
}

// A virtual clock drives real focus and version triggers. Only the HTTP peer
// is controlled: it can finish any outstanding read, even after cancellation.
for (const order of ["012", "021", "102", "120", "201", "210"]) {
  test("working diff completion order " + order, async () => {
    const root = frame();
    const reads: Array<() => void> = [];
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      const { repo, comparison } = JSON.parse(String(init.body));
      const id = String(reads.length);
      const path = id + ".md";
      return new Promise<Response>((resolve) => {
        reads.push(() =>
          resolve(
            Response.json({
              id,
              repo,
              comparison,
              base: "HEAD",
              head: "",
              label: "Working",
              warnings: [],
              files: [{ path, status: "M", additions: 1, deletions: 1, binary: false }],
              patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`,
              metrics: { gitMs: 0, totalMs: 0, patchBytes: 80, cacheHit: false },
            }),
          ),
        );
      });
    });
    const draw = async (version: number, repo = "/one") => {
      await act(async () => root.render(<Changes repo={repo} version={version} />));
    };
    await draw(0);
    vi.advanceTimersByTime(0);
    await draw(1);
    await draw(2);
    vi.advanceTimersByTime(4000);
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(4000);
    expect(reads).toHaveLength(3);
    let newest = -1;
    for (const n of order) {
      await act(async () => reads[Number(n)]!());
      newest = Math.max(newest, Number(n));
      expect(mount?.textContent).toBe(newest + ".md");
    }
    await draw(3);
    vi.advanceTimersByTime(4000);
    await draw(4, "/two");
    vi.advanceTimersByTime(0);
    await act(async () => reads[4]!());
    await act(async () => reads[3]!());
    expect(mount?.textContent).toBe("4.md");
  });
}
