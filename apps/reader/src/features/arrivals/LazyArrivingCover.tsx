import { cn } from "@/lib/utils";
import { lazy, Suspense, useLayoutEffect, useState, type ComponentType } from "react";
import type { ArrivalSheetProps } from "./ArrivalSheet";
import type { ArrivingCoverProps } from "./ArrivingCover";
import { useArrivalEnvironment } from "./arrival-store";

// The drawing and the sheet load with the first arrival, so the Library
// does not carry them. Once a chunk is here its component renders at once:
// React.lazy suspends on its first render even when the chunk is loaded,
// and React then holds the fallback for up to 300 ms. Keep the first
// component for each place to avoid remounting the drawing.
let LoadedCover: ComponentType<ArrivingCoverProps> | null = null;
const loadCover = () =>
  import("./ArrivingCover").then((module) => {
    LoadedCover = module.ArrivingCover;
    return module;
  });
const LazyCover = lazy(() => loadCover().then((module) => ({ default: module.ArrivingCover })));

let LoadedSheet: ComponentType<ArrivalSheetProps> | null = null;
const loadSheet = () =>
  import("./ArrivalSheet").then((module) => {
    LoadedSheet = module.ArrivalSheet;
    return module;
  });
const LazySheet = lazy(() => loadSheet().then((module) => ({ default: module.ArrivalSheet })));

/** Start loading the drawing, and its engine, before the first book needs it. */
export function preloadArrivingCover() {
  void loadCover().then((module) => module.warmArrivingCover());
}

/**
 * Start loading the arrival sheet and the drawing while you choose files,
 * so a slow phone shows the sheet with the import, not after it.
 */
export function preloadArrivals() {
  void loadSheet()
    .then((module) => module.loadBindingSheets())
    .catch(() => {});
  void loadCover();
}

/** The sheet one book on its own arrives in, loaded when it is first needed. */
export function LazyArrivalSheet(props: ArrivalSheetProps) {
  // Own the cover outside Suspense. Rotating to a wide notice can unmount
  // this wrapper before the sheet code arrives.
  const { records } = useArrivalEnvironment();
  const { arrivalKey } = props;
  useLayoutEffect(() => {
    records.present(arrivalKey, true);
    return () => records.present(arrivalKey, false);
  }, [records, arrivalKey]);
  const [Sheet] = useState(() => LoadedSheet ?? LazySheet);
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  );
}

/**
 * A cover while its book arrives, in the look of the page's arrival
 * environment; plain paper while the drawing loads.
 */
export function LazyArrivingCover(
  props: Omit<ArrivingCoverProps, "look" | "onSettled" | "relief">,
) {
  const { records, look, reliefFor } = useArrivalEnvironment();
  const [Cover] = useState(() => LoadedCover ?? LazyCover);
  return (
    <Suspense fallback={<span className={cn("block bg-secondary", props.className)} />}>
      <Cover
        {...props}
        look={props.arrival.sheet ? "calm" : look}
        relief={reliefFor(props.arrival.sourceFileId)}
        onSettled={() => records.settle(props.arrival.key)}
      />
    </Suspense>
  );
}
