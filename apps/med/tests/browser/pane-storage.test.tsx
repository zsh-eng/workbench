import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vite-plus/test";
import { usePaneTree } from "../../src/web/components/PaneTree";

const key = "review-opened-in-two-windows";
const roots = new Set<Root>();

// Each window has its own React tree and shares the browser's storage.
function openWindow() {
  let panes: ReturnType<typeof usePaneTree>;
  function Layout() {
    panes = usePaneTree({ key, initial: () => ({ id: "session" }) });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.add(root);
  flushSync(() => root.render(<Layout />));
  return {
    get panes() {
      return panes;
    },
    close() {
      root.unmount();
      roots.delete(root);
    },
  };
}
afterEach(() => {
  for (const root of roots) root.unmount();
  roots.clear();
  localStorage.removeItem("med:panes:v1:" + key);
});

test("a review with no agent reopens alone even if it closed before the delayed save", () => {
  const first = openWindow();
  flushSync(() => first.panes.adopt({ id: "review" }));
  first.close();
  expect(openWindow().panes.open).toEqual(["review"]);
});

test("another window's delayed default and an idle window closing both yield to an edited split", () => {
  const first = openWindow();
  const waiting = openWindow();
  flushSync(() => first.panes.show("review"));
  first.close();
  const idle = openWindow();
  expect(idle.panes.open).toHaveLength(2);
  flushSync(() => waiting.panes.adopt({ id: "review" }));
  waiting.close();
  expect(openWindow().panes.root).toEqual(idle.panes.root);
  const active = openWindow();
  flushSync(() => active.panes.setSizes([], [0.65, 0.35]));
  const resized = active.panes.root;
  expect(resized).not.toEqual(idle.panes.root);
  active.close();
  idle.close();
  expect(openWindow().panes.root).toEqual(resized);
});
