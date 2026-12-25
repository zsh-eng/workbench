import { afterEach, expect, test, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { createRoot, type Root } from "react-dom/client";
import { HandoffContext } from "../../src/web/components/session/HandoffCard";
import { SessionMarkdown } from "../../src/web/components/session/SessionMarkdown";
import "../../src/web/pierre-theme";
import { initializeTheme } from "../../src/web/themes";

let root: Root | undefined;
let frame: HTMLDivElement | undefined;
const start = location.pathname;
afterEach(() => {
  vi.restoreAllMocks();
  root?.unmount();
  frame?.remove();
  root = undefined;
  frame = undefined;
  history.replaceState(null, "", start);
});

function show(text: string) {
  initializeTheme();
  frame = document.createElement("div");
  document.body.append(frame);
  root = createRoot(frame);
  const own = vi.fn<() => void>();
  root.render(
    <HandoffContext.Provider value={{ title: "Own review", open: own, id: "r_own" }}>
      <SessionMarkdown text={text} streaming={false} />
    </HandoffContext.Provider>,
  );
  return own;
}

test("a link to a review of this Med's opens it here, not in a new window", async () => {
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  const own = show(
    [
      `The fix is in [the review](${location.origin}/review/r_other?from=reply), with tests.`,
      "",
      `[Review changes here](${location.origin}/review/r_own)`,
    ].join("\n"),
  );
  // In a sentence, the link stays a link and opens the review's workspace.
  await page.getByRole("link", { name: "the review" }).click();
  expect(location.pathname).toBe("/review/r_other");
  // On its own line, it is the review's card.
  await page.getByRole("button", { name: "Open the review: Own review" }).click();
  expect(own).toHaveBeenCalledOnce();
  expect(opened).not.toHaveBeenCalled();
});

test("review links and cards stay in-app with live cross-thread titles even when the current thread has no attached review yet", async () => {
  initializeTheme();
  frame = document.createElement("div");
  document.body.append(frame);
  root = createRoot(frame);
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  const otherId = "r_0123456789abcdef01234567";
  root.render(
    <HandoffContext.Provider
      value={{
        ownTitles: new Map(),
        titles: new Map([[otherId, "Updated live title"]]),
        openReview: () => {},
      }}
    >
      <SessionMarkdown
        text={[
          `See [the inline link](http://127.0.0.1:6330/review/${otherId}) for details.`,
          "",
          `[Review changes here](http://127.0.0.1:6330/review/${otherId})`,
        ].join("\n")}
        streaming={false}
      />
    </HandoffContext.Provider>,
  );

  // Card resolves live title from cross-thread titles instead of stale "Review changes here"
  // and recognizes loopback Med review URLs even on a different port.
  const card = page.getByRole("button", { name: "Open the review: Updated live title" });
  await expect.element(card).toBeVisible();
  expect(card.element().textContent).toContain("Review in Med");
  expect(card.element().textContent).not.toContain("new tab");
  await card.click();
  expect(location.pathname).toBe(`/review/${otherId}`);
  expect(opened).not.toHaveBeenCalled();

  // Inline link also stays in-app rather than opening a new browser tab.
  history.replaceState(null, "", start);
  await page.getByRole("link", { name: "the inline link" }).click();
  expect(location.pathname).toBe(`/review/${otherId}`);
  expect(opened).not.toHaveBeenCalled();
});
