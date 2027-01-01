import { Tooltip } from "@base-ui/react/tooltip";
import { lazy, Suspense } from "react";
import { WorkerPoolContextProvider } from "@pierre/diffs/react";
import PierreWorker from "@pierre/diffs/worker/worker.js?worker";
import { themeController } from "./themes";
import { LocalFiles } from "./components/LocalFiles";
import { CodeSizeSync, HIGHLIGHTER, PierreThemeSync } from "./pierre-theme";
import { AppTooltip } from "./components/ToolButton";
import { UpdateNotice } from "./components/UpdateNotice";

const poolOptions = {
  workerFactory: () => new PierreWorker(),
  poolSize: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)),
  totalASTLRUCacheSize: 80,
};
const MedWindow = lazy(() => import("../v2/app/MedV2App"));

export default function StandaloneFiles() {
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
        <LocalFiles>
          <Suspense fallback={null}>
            <MedWindow />
          </Suspense>
        </LocalFiles>
      </Tooltip.Provider>
    </WorkerPoolContextProvider>
  );
}
