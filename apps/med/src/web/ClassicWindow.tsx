import { Tooltip } from "@base-ui/react/tooltip";
import { lazy, memo, Suspense } from "react";
import { WorkerPoolContextProvider } from "@pierre/diffs/react";
import PierreWorker from "@pierre/diffs/worker/worker.js?worker";
import { themeController } from "./themes";
import { VaultWorkspace } from "./components/VaultWorkspace";
import { LocalFiles } from "./components/LocalFiles";
import { App } from "./App";
import { CodeSizeSync, HIGHLIGHTER, PierreThemeSync } from "./pierre-theme";
import { AppTooltip } from "./components/ToolButton";
import { UpdateNotice } from "./components/UpdateNotice";
import { WorkspaceHost, WorkspaceViews } from "./components/Workspaces";
import { createPatchParser } from "./workers/client";

const controllerOptions = {};
const poolOptions = {
  workerFactory: () => new PierreWorker(),
  poolSize: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)),
  totalASTLRUCacheSize: 80,
};
// The workspace list renders its views again on every switch. A review renders
// again only for its own state, so showing a hidden one does not render it.
const WorkspaceApp = memo(App);
const ElementsPage = lazy(() => import("./components/elements/ElementsPage"));
const ScreensPage = lazy(() => import("./components/screens/ScreensPage"));
const Prototype = lazy(() => import("./components/screens/prototypes/Prototype"));

function Root() {
  if (location.pathname === "/elements")
    return (
      <Suspense fallback={null}>
        <ElementsPage />
      </Suspense>
    );
  // A design tool, like Storybook: its frames need the dev server's demo page.
  if (import.meta.env.DEV && location.pathname === "/screens")
    return (
      <Suspense fallback={null}>
        <ScreensPage />
      </Suspense>
    );
  if (import.meta.env.DEV && location.pathname.startsWith("/screens/prototype/"))
    return (
      <Suspense fallback={null}>
        <Prototype />
      </Suspense>
    );
  return (
    <WorkspaceHost>
      <VaultWorkspace>
        <LocalFiles>
          <WorkspaceViews options={controllerOptions} createParser={createPatchParser}>
            {(controller) => <WorkspaceApp controller={controller} />}
          </WorkspaceViews>
        </LocalFiles>
      </VaultWorkspace>
    </WorkspaceHost>
  );
}

/** Only Classic opens its workspaces and its own worker pool. Read the
 * theme after main has applied the stored choice for this window. */
export default function ClassicWindow() {
  const highlighterOptions = {
    theme: themeController.getSnapshot().active.pierreTheme,
    preferredHighlighter: HIGHLIGHTER,
    // Each token in a diff is its own element, so a name that the pointer rests
    // on can show its definition (SymbolHover.tsx).
    useTokenTransformer: true,
  };
  return (
    <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={highlighterOptions}>
      <Tooltip.Provider delay={400} closeDelay={80} timeout={500}>
        <div className="med-titlebar-band" aria-hidden="true" />
        <PierreThemeSync />
        <CodeSizeSync />
        <UpdateNotice />
        <AppTooltip />
        <Root />
      </Tooltip.Provider>
    </WorkerPoolContextProvider>
  );
}
