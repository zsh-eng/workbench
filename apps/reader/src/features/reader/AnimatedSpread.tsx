import type { PaginationConfig } from "@/lib/pagination-v2";
import { getBodyLineHeight } from "@/lib/pagination-v2/shared/spacing";
import type { ResolvedSpread, SpreadConfig } from "@/lib/pagination-v2/types";
import { motion, useIsPresent, usePresenceData } from "motion/react";
import { lazy, memo, Suspense, useState } from "react";
import { PageFurniture } from "./PageFurniture";
import { PageSliceView } from "./PageSliceView";
import type { PaperGrain } from "./paper/paper-grain";
import type { HighlightMark } from "@zsh-eng/text-highlighter/pen";
import type {
  HighlightNib,
  PaperInk as PaperInkPlace,
} from "./paper/paper-preference";
import { MOTION } from "@/lib/motion";
import { getPageContentKey } from "./spread-identity";

// The ink and pigment passes (Debug paper) load only with grain on.
const PaperMarks = lazy(() =>
  import("./paper/PaperMarks").then((module) => ({
    default: module.PaperMarks,
  })),
);
const PaperInk = lazy(() =>
  import("./paper/PaperInk").then((module) => ({ default: module.PaperInk })),
);
// A pen's strokes load only once a pen is chosen.
const MarkerStrokes = lazy(() =>
  import("./marker/MarkerStrokes").then((module) => ({
    default: module.MarkerStrokes,
  })),
);

export type NavDirection = "forward" | "backward" | "instant";

/** The height a page's text fills: whole lines, where text keeps a grid. */
function getPageTextHeight({ layoutTheme, viewport }: PaginationConfig) {
  if (!layoutTheme.bookRhythm) return viewport.height;
  const lineHeight = getBodyLineHeight(layoutTheme);
  return Math.floor(viewport.height / lineHeight) * lineHeight;
}

export interface SpreadViewProps {
  spread: ResolvedSpread;
  spreadConfig: SpreadConfig;
  columnSpacingPx: number;
  paginationConfig: PaginationConfig;
  showDebugOutlines?: boolean;
  paddingTopPx: number;
  paddingBottomPx: number;
  paddingLeftPx: number;
  paddingRightPx: number;
  /** Paper grain under the text (Debug); see paper/paper-grain.ts. */
  paper?: PaperGrain;
  /** Where the ink sits in the grain (Debug); see paper/paper-preference. */
  ink?: PaperInkPlace;
  /**
   * The pen highlights are drawn with: with grain (Debug), a pen's
   * highlight is pigment; without, its strokes. A plain underline or
   * strike is a band in CSS (App.css).
   */
  nib?: HighlightNib;
  mark?: HighlightMark;
}

interface AnimatedSpreadProps extends SpreadViewProps {
  disableAnimations?: boolean;
}

/** Padding added around the text area so text doesn't sit at the edge of the page. */
export const PAGE_PADDING_X = 32;
export const PAGE_PADDING_Y = 48;

export const SpreadView = memo(function SpreadView({
  spread,
  spreadConfig,
  columnSpacingPx,
  paginationConfig,
  showDebugOutlines = false,
  paddingTopPx,
  paddingBottomPx,
  paddingLeftPx,
  paddingRightPx,
  paper = "off",
  ink = "on",
  nib = "plain",
  mark = "highlight",
}: SpreadViewProps) {
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      data-highlight-mark={mark === "highlight" ? undefined : mark}
      style={{
        paddingTop: `${paddingTopPx}px`,
        paddingBottom: `${paddingBottomPx}px`,
        paddingLeft: `${paddingLeftPx}px`,
        paddingRight: `${paddingRightPx}px`,
      }}
    >
      {/* With the ink in the paper, both lie over the text, the tooth
          first (App.css). */}
      {paper !== "off" && (
        <div className="reader-paper-tooth" aria-hidden="true" />
      )}
      {paper !== "off" && (
        <div className="reader-paper-grain" aria-hidden="true" />
      )}
      {paper === "rich" && (
        <div className="reader-paper-vignette" aria-hidden="true" />
      )}
      {paper !== "off" && nib !== "plain" && mark === "highlight" && (
        <Suspense fallback={null}>
          <PaperMarks grain={paper} content={spread} />
        </Suspense>
      )}
      {paper === "off" && nib !== "plain" && (
        <Suspense fallback={null}>
          <MarkerStrokes nib={nib} mark={mark} content={spread} />
        </Suspense>
      )}
      {paper !== "off" && ink === "gl" && (
        <Suspense fallback={null}>
          <PaperInk grain={paper} content={spread} />
        </Suspense>
      )}
      <PageFurniture
        spread={spread}
        columns={spreadConfig.columns}
        columnGapPx={columnSpacingPx}
        paddingTopPx={paddingTopPx}
        paddingLeftPx={paddingLeftPx}
        paddingRightPx={paddingRightPx}
        textHeightPx={getPageTextHeight(paginationConfig)}
        fontFamily={paginationConfig.fontConfig.bodyFamily}
        fontSizePx={paginationConfig.layoutTheme.baseFontSizePx}
        lineHeightPx={getBodyLineHeight(paginationConfig.layoutTheme)}
      />
      {/* Pages clip only vertically. Glyph ink can extend past the text
          column, such as a line-initial "j" or a line-final italic "f", and
          the page margin must show it. The spread still clips at the stage
          edge above. */}
      <div
        className="relative grid h-full w-full overflow-x-visible overflow-y-clip"
        style={{
          gridTemplateColumns: `repeat(${spreadConfig.columns}, minmax(0, 1fr))`,
          columnGap: `${columnSpacingPx}px`,
        }}
      >
        {spread.slots.map((slot) => {
          if (slot.kind === "gap") {
            return (
              <div
                key={`gap-${slot.slotIndex}`}
                className={
                  showDebugOutlines
                    ? "h-full w-full bg-transparent reader-container-outline"
                    : "h-full w-full bg-transparent"
                }
              />
            );
          }

          return (
            <div
              key={`page-${slot.slotIndex}-${getPageContentKey(slot.page)}`}
              data-reader-page-slot={slot.slotIndex}
              data-reader-current-page={slot.page.currentPage}
              data-reader-chapter-index={slot.page.chapterIndex}
              className={
                showDebugOutlines
                  ? "relative h-full w-full overflow-x-visible overflow-y-clip reader-container-outline"
                  : "relative h-full w-full overflow-x-visible overflow-y-clip"
              }
            >
              <div
                className="pointer-events-none absolute inset-0"
                aria-hidden="true"
              />
              <div
                className="relative z-10 h-full w-full overflow-x-visible overflow-y-clip"
                data-reader-page-content
              >
                {slot.page.content.map((slice, i) => (
                  <PageSliceView
                    key={`${slice.blockId}-${slot.slotIndex}-${i}`}
                    slice={slice}
                    sliceIndex={i}
                    baseFontSize={paginationConfig.fontConfig.baseSizePx}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

/**
 * A tap, a key or a button turns the page with a cross-fade: the new page
 * fades in over the old one, which waits under it and leaves unseen. Only one
 * layer changes, on the compositor, and the two pages' ink mixes with no dip
 * to the paper colour. A swipe moves the page itself (`useSpreadSwipeNavigation`).
 * Reduced motion keeps the fade, which moves nothing.
 */
const pageVariants = {
  initial: (dir: NavDirection) => ({ opacity: dir === "instant" ? 1 : 0 }),
  animate: { opacity: 1, transition: MOTION.pageFade },
  exit: (dir: NavDirection) => ({
    opacity: 0,
    transition: {
      duration: 0,
      delay: dir === "instant" ? 0 : MOTION.pageFade.duration,
    },
  }),
};

export function AnimatedSpread({
  spread,
  spreadConfig,
  columnSpacingPx,
  paginationConfig,
  showDebugOutlines = false,
  disableAnimations = false,
  paddingTopPx,
  paddingBottomPx,
  paddingLeftPx,
  paddingRightPx,
  paper,
  ink,
  nib,
  mark,
}: AnimatedSpreadProps) {
  const rawDirection =
    (usePresenceData() as NavDirection | undefined) ?? "instant";
  const isPresent = useIsPresent();

  // Freeze the direction the moment a component starts exiting so that rapid
  // navigation (which changes AnimatePresence's `custom` prop) cannot change
  // how a page that is already leaving goes.
  //
  // Why this is needed: PresenceChild's useMemo depends on `onExitComplete`,
  // which AnimatePresence recreates on every render. This means usePresenceData()
  // is effectively live — all components (including ones already exiting) see the
  // latest `custom` value after any parent re-render.
  const [presenceSnapshot, setPresenceSnapshot] = useState(() => ({
    direction: rawDirection,
    isPresent,
  }));
  let direction = presenceSnapshot.direction;

  if (isPresent) {
    direction = rawDirection;
    if (
      !presenceSnapshot.isPresent ||
      presenceSnapshot.direction !== rawDirection
    ) {
      setPresenceSnapshot({ direction: rawDirection, isPresent });
    }
  } else if (presenceSnapshot.isPresent) {
    direction = rawDirection;
    setPresenceSnapshot({ direction: rawDirection, isPresent });
  }

  // The current spread stays on top: the new page of a cross-fade fades in over
  // the old, and while the swipe stage owns movement, a retained spread cannot
  // flash over the adjacent page that the swipe already revealed.
  const zIndex = isPresent ? 1 : 0;

  return (
    <motion.div
      className="absolute inset-0 h-full w-full overflow-hidden bg-background"
      style={{ zIndex }}
      custom={direction}
      variants={disableAnimations ? undefined : pageVariants}
      initial={disableAnimations ? false : "initial"}
      animate={disableAnimations ? undefined : "animate"}
      exit={disableAnimations ? undefined : "exit"}
    >
      <SpreadView
        spread={spread}
        spreadConfig={spreadConfig}
        columnSpacingPx={columnSpacingPx}
        paginationConfig={paginationConfig}
        showDebugOutlines={showDebugOutlines}
        paddingTopPx={paddingTopPx}
        paddingBottomPx={paddingBottomPx}
        paddingLeftPx={paddingLeftPx}
        paddingRightPx={paddingRightPx}
        paper={paper}
        ink={ink}
        nib={nib}
        mark={mark}
      />
    </motion.div>
  );
}
