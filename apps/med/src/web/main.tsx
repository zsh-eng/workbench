import { Tooltip } from "@base-ui/react/tooltip";
import { lazy, memo, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { WorkerPoolContextProvider } from "@pierre/diffs/react";
import PierreWorker from "@pierre/diffs/worker/worker.js?worker";
import { applyWindowTheme, readInitialTheme } from "../v2/app/use-theme-mode";
import { initializeTheme, themeController } from "./themes";
import { VaultWorkspace } from "./components/VaultWorkspace";
import { LocalFiles } from "./components/LocalFiles";
import { App } from "./App";
import { CodeSizeSync, HIGHLIGHTER, PierreThemeSync } from "./pierre-theme";
import { AppTooltip } from "./components/ToolButton";
import { UpdateNotice } from "./components/UpdateNotice";
import { WorkspaceHost, WorkspaceViews } from "./components/Workspaces";
import { authorizeBrowser } from "./data/auth";
import { startSettingsFile } from "./data/settings-file";
import { watchTitleBar } from "./data/title-bar";
import { routeFirstRun } from "./data/setup";
import { createPatchParser } from "./workers/client";
import "./reset.css";
import "./components/TitleRow.css";

if (import.meta.env.DEV) {
  void import("virtual:stylex:runtime");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/virtual:stylex.css";
  document.head.append(css);
}

const isDesignRoute = location.pathname === "/design";
const isClassicRoute =
  location.pathname === "/elements" ||
  location.pathname === "/classic" ||
  new URLSearchParams(location.search).get("view") === "classic" ||
  // The repository file viewer and standalone editor still live in Classic.
  location.pathname === "/file" ||
  location.pathname === "/files" ||
  location.pathname.startsWith("/file/") ||
  (import.meta.env.DEV &&
    (location.pathname === "/screens" || location.pathname.startsWith("/screens/prototype/")));
const isV2Route = !isDesignRoute && !isClassicRoute;
if (isDesignRoute) document.title = "Med · Design";
if (!isDesignRoute) {
  watchTitleBar();
  await authorizeBrowser().catch(() => {});
  if (!isClassicRoute && location.pathname === "/") await routeFirstRun();
}
if (isV2Route) applyWindowTheme(readInitialTheme());
else initializeTheme();
// Classic manages its own global settings file stream; v2 pages open theirs on demand.
if (isClassicRoute && location.pathname !== "/elements") startSettingsFile();
const controllerOptions = {};
const poolOptions = {
  workerFactory: () => new PierreWorker(),
  poolSize: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)),
  totalASTLRUCacheSize: 80,
};
const highlighterOptions = {
  theme: themeController.getSnapshot().active.pierreTheme,
  preferredHighlighter: HIGHLIGHTER,
  // Each token in a diff is its own element, so a name that the pointer rests
  // on can show its definition (SymbolHover.tsx).
  useTokenTransformer: true,
};
// The workspace list renders its views again on every switch. A review renders
// again only for its own state, so showing a hidden one does not render it.
const WorkspaceApp = memo(App);
const ElementsPage = lazy(() => import("./components/elements/ElementsPage"));
const DesignPage = lazy(() => import("../v2/design/DesignPage"));
const MedV2App = lazy(() => import("../v2/app/MedV2App"));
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

const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing");
createRoot(root).render(
  isDesignRoute ? (
    <Suspense fallback={null}>
      <DesignPage />
    </Suspense>
  ) : isV2Route ? (
    <Suspense fallback={null}>
      <MedV2App />
    </Suspense>
  ) : (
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
  ),
);
