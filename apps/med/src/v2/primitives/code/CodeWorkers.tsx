import { WorkerPoolContextProvider } from "@pierre/diffs/react";
import PierreWorker from "@pierre/diffs/worker/worker.js?worker";
import type { ReactNode } from "react";
import { CODE_HIGHLIGHTER, CODE_THEMES } from "@/v2/theme/code";

const poolOptions = {
  workerFactory: () => new PierreWorker(),
  poolSize: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)),
  totalASTLRUCacheSize: 80,
};
const highlighterOptions = { theme: CODE_THEMES, preferredHighlighter: CODE_HIGHLIGHTER };

/**
 * Pierre's workers, which colour the code of a diff away from the page's
 * thread. Every view of code inside uses them. Pierre keeps one pool for the
 * window, so two of these share it, and it stops when the last one goes.
 */
export function CodeWorkers({ children }: { children: ReactNode }) {
  return (
    <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={highlighterOptions}>
      {children}
    </WorkerPoolContextProvider>
  );
}
