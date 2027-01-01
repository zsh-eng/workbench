import { lazy, Suspense } from "react";
import type { HighlightPreference } from "./highlight-preference";

const MarkerStrokes = lazy(() =>
  import("./MarkerStrokes").then((module) => ({
    default: module.MarkerStrokes,
  })),
);

/** The CSS mark stays visible until the pen has measured the text. */
export function PenLayer({ nib, mark, content }: HighlightPreference & { content: unknown }) {
  if (nib === "plain") return null;
  return (
    <Suspense fallback={null}>
      <MarkerStrokes nib={nib} mark={mark} content={content} />
    </Suspense>
  );
}
