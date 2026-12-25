import type { ReaderChromeSurfaceProps } from "@/features/reader/chrome";
import { MOTION } from "@/lib/motion";
import type { ChapterEntry } from "@/features/reader/types";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useCallback, useState, type ReactNode } from "react";
import { FooterChapterRow } from "./FooterChapterRow";
import { FooterScrubberLoading } from "./FooterLoadingState";
import { FooterPageIndicator } from "./FooterPageIndicator";
import { FooterScrubberCanvas } from "./FooterScrubberCanvas";

export interface ReaderFooterProps {
  /** Another bottom surface owns the viewport; omit even the exit animation. */
  suppressed?: boolean;
  chromeVisible: boolean;
  isMobile: boolean;
  chromeSurfaceProps?: ReaderChromeSurfaceProps;
  currentPage: number;
  pageStep?: number;
  totalPages: number;
  currentChapterIndex: number;
  currentChapterEndIndex: number;
  displayChapterIndex: number | null;
  isContentsOpen: boolean;
  /** Contents was tapped before the Reader took taps; it opens when it does. */
  isContentsRequested?: boolean;
  chapterEntries: ChapterEntry[];
  chapterStartPages: (number | null)[];
  onScrubPreview: (page: number) => void;
  onScrubCommit: (page: number) => void;
  onGoToChapter: (chapterIndex: number) => void;
  onPrevChapter: () => void;
  onOpenContents: () => void;
  /** The Notes Island capsule. It rides on the footer while the chrome shows. */
  noteAccessory?: ReactNode;
  /**
   * A prompt about where to read, such as a newer position from another
   * device. It sits just above the footer, and at the bottom edge while
   * the footer is hidden; on a phone it takes the left, beside the capsule.
   * With `hoverChrome`, it keeps the footer shown until it is answered.
   */
  prompt?: ReactNode;
  /** The jacket is already moving into the prompt from the import sheet. */
  receivingJacket?: boolean;
  /** A pointer's hover over the bottom rail shows and hides the chrome. */
  hoverChrome?: boolean;
  isLoading?: boolean;
  showPageNumbers?: boolean;
  /** Progress content shared by the Reader and debug playground. */
  pageIndicator?: ReactNode;
  /** A line under the page number, such as scroll mode's chapter time. */
  progressLabel?: ReactNode;
}

export function ReaderFooter({
  suppressed = false,
  chromeVisible,
  isMobile,
  chromeSurfaceProps,
  currentPage,
  pageStep = 1,
  totalPages,
  currentChapterIndex,
  currentChapterEndIndex,
  displayChapterIndex,
  isContentsOpen,
  isContentsRequested = false,
  chapterEntries,
  chapterStartPages,
  onScrubPreview,
  onScrubCommit,
  onGoToChapter,
  onPrevChapter,
  onOpenContents,
  noteAccessory,
  prompt,
  receivingJacket,
  hoverChrome = false,
  isLoading = false,
  showPageNumbers = true,
  pageIndicator,
  progressLabel,
}: ReaderFooterProps) {
  const reducedMotion = useReducedMotion();
  const [cancelMomentumSignal, setCancelMomentumSignal] = useState(0);
  // How far the footer rises above its own bottom padding, kept from the
  // last time it showed: the prompt rises as far.
  const [rise, setRise] = useState(0);
  const measureFooter = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(() => {
      const padding = parseFloat(getComputedStyle(node).paddingBottom) || 0;
      setRise(node.offsetHeight - padding);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const animateReadyTransition = false;
  const animateLoadingTransition = false;
  const preserveDetailsWhileLoading = false;

  const interruptScrubberMomentum = useCallback(() => {
    setCancelMomentumSignal((signal) => signal + 1);
  }, []);

  const handleGoToChapter = useCallback(
    (chapterIndex: number) => {
      interruptScrubberMomentum();
      onGoToChapter(chapterIndex);
    },
    [interruptScrubberMomentum, onGoToChapter],
  );

  const handlePrevChapter = useCallback(() => {
    interruptScrubberMomentum();
    onPrevChapter();
  }, [interruptScrubberMomentum, onPrevChapter]);

  const detailCurrentPage = currentPage;
  const detailTotalPages = totalPages;
  const detailCurrentChapterIndex = currentChapterIndex;
  const detailCurrentChapterEndIndex = currentChapterEndIndex;
  const detailChapterStartPages = chapterStartPages;
  if (suppressed) return null;
  // A pointer that nears the prompt crosses the bottom rail, and a footer
  // that hover shows and hides would carry the prompt away from it.
  // A narrow window can have a mouse. Receive the jacket at the bottom
  // before the hover controls lift the prompt and its miniature together.
  const footerVisible = !receivingJacket && (chromeVisible || (hoverChrome && Boolean(prompt)));
  const footerShown = footerVisible && rise > 0;
  const promptY = footerShown ? -(rise + 8) : 0;

  return (
    <>
      <AnimatePresence initial={false}>
        {prompt && (
          <motion.div
            key="foot-prompt"
            data-above-notes={footerShown && noteAccessory ? "" : undefined}
            className={cn(
              "pointer-events-none absolute inset-x-0 z-30 flex px-3 *:pointer-events-auto sm:px-4",
              isMobile ? "justify-start" : "justify-center",
            )}
            style={{ bottom: "max(env(safe-area-inset-bottom), 0.75rem)" }}
            initial={
              receivingJacket
                ? false
                : {
                    opacity: 0,
                    y: reducedMotion ? promptY : promptY + 76,
                    scale: reducedMotion ? 1 : 0.97,
                  }
            }
            animate={{
              opacity: 1,
              y: promptY,
              scale: 1,
              transition: reducedMotion
                ? { duration: 0 }
                : {
                    opacity: { duration: 0.15 },
                    y: { type: "spring", stiffness: 390, damping: 35, mass: 0.88 },
                    scale: { duration: 0.26 },
                  },
            }}
            exit={
              reducedMotion
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    y: promptY + 112,
                    transition: {
                      duration: 0.24,
                      ease: [0.42, 0, 0.82, 0.5],
                      opacity: { duration: 0.16, delay: 0.08 },
                    },
                  }
            }
          >
            {prompt}
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {footerVisible && (
          <motion.div
            ref={measureFooter}
            key={isMobile ? "mobile-footer" : "desktop-footer"}
            data-reader-footer=""
            initial={isMobile ? { y: "100%", opacity: 0 } : { opacity: 0 }}
            animate={
              isMobile
                ? {
                    y: 0,
                    opacity: 1,
                    transition: {
                      y: MOTION.chromeEnter,
                      opacity: MOTION.chromeFadeIn,
                    },
                  }
                : { opacity: 1, transition: MOTION.desktopChromeFade }
            }
            exit={
              isMobile
                ? {
                    y: "100%",
                    opacity: 0,
                    transition: {
                      y: MOTION.chromeExit,
                      opacity: MOTION.chromeFadeOut,
                    },
                  }
                : { opacity: 0, transition: MOTION.desktopChromeFade }
            }
            className="absolute inset-x-0 bottom-0 z-20 overflow-visible border-t border-border/70 bg-background/88 backdrop-blur-xl"
            {...chromeSurfaceProps}
            style={{
              paddingBottom: "max(env(safe-area-inset-bottom), 0.75rem)",
            }}
          >
            <LeavingInert>
              {noteAccessory && (
                <div
                  // A capsule action stops a scrubber fling before it opens notes.
                  onClickCapture={interruptScrubberMomentum}
                  className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+0.5rem)] flex flex-col"
                >
                  {noteAccessory}
                </div>
              )}

              <div className="mx-auto flex max-w-7xl flex-col px-3 pt-1 sm:px-4">
                <FooterChapterRow
                  currentChapterIndex={currentChapterIndex}
                  displayChapterIndex={displayChapterIndex}
                  chapterEntries={chapterEntries}
                  detailCurrentChapterIndex={detailCurrentChapterIndex}
                  currentChapterEndIndex={currentChapterEndIndex}
                  detailCurrentChapterEndIndex={detailCurrentChapterEndIndex}
                  chapterStartPages={detailChapterStartPages}
                  showPageNumbers={showPageNumbers}
                  currentPage={detailCurrentPage}
                  totalPages={detailTotalPages}
                  onGoToChapter={handleGoToChapter}
                  onPrevChapter={handlePrevChapter}
                  onOpenContents={onOpenContents}
                  isContentsOpen={isContentsOpen}
                  isContentsRequested={isContentsRequested}
                  isLoading={isLoading}
                  preserveDetailsWhileLoading={preserveDetailsWhileLoading}
                  animateReadyDetails={animateReadyTransition}
                />
                <div className="px-1">
                  <div className="relative h-14">
                    <AnimatePresence>
                      {isLoading ? (
                        <motion.div
                          key="loading"
                          className="absolute inset-0"
                          initial={
                            animateLoadingTransition ? { opacity: 0, filter: "blur(6px)" } : false
                          }
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0, filter: "blur(6px)" }}
                          transition={
                            animateLoadingTransition
                              ? { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
                              : undefined
                          }
                        >
                          <FooterScrubberLoading />
                        </motion.div>
                      ) : (
                        <motion.div
                          key="ready"
                          className="absolute inset-0"
                          initial={
                            animateReadyTransition
                              ? {
                                  opacity: 0,
                                  filter: "blur(8px)",
                                  clipPath: "inset(0 50% 0 50%)",
                                }
                              : false
                          }
                          animate={{
                            opacity: 1,
                            filter: "blur(0px)",
                            clipPath: "inset(0 0% 0 0%)",
                          }}
                          exit={{ opacity: 0, filter: "blur(4px)" }}
                          transition={
                            animateReadyTransition
                              ? {
                                  opacity: {
                                    duration: 0.22,
                                    ease: [0.22, 1, 0.36, 1],
                                  },
                                  filter: {
                                    duration: 0.22,
                                    ease: [0.22, 1, 0.36, 1],
                                  },
                                  clipPath: {
                                    duration: 0.46,
                                    ease: [0.22, 1, 0.36, 1],
                                  },
                                }
                              : undefined
                          }
                        >
                          <motion.div
                            initial={animateReadyTransition ? { opacity: 0.72 } : false}
                            animate={{ opacity: 1 }}
                            transition={animateReadyTransition ? { duration: 0.18 } : undefined}
                          >
                            <FooterScrubberCanvas
                              pageStep={pageStep}
                              currentPage={currentPage}
                              totalPages={totalPages}
                              chapterStartPages={chapterStartPages}
                              onScrubCommit={onScrubCommit}
                              onScrubPreview={onScrubPreview}
                              cancelMomentumSignal={cancelMomentumSignal}
                            />
                          </motion.div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
                <div className="relative">
                  {showPageNumbers && !isLoading && pageIndicator ? (
                    pageIndicator
                  ) : (
                    <FooterPageIndicator
                      showPageNumbers={showPageNumbers}
                      currentPage={detailCurrentPage}
                      totalPages={detailTotalPages}
                      isLoading={isLoading}
                      preserveDetailsWhileLoading={preserveDetailsWhileLoading}
                      animateReadyDetails={animateReadyTransition}
                    />
                  )}
                  {progressLabel}
                </div>
              </div>
            </LeavingInert>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/** A footer that is sliding away still shows, but takes no input: hidden
 * chrome is not a target. The mark lets tests wait for the exit to end. */
function LeavingInert({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  return (
    <div
      inert={!present}
      data-reader-footer-leaving={present ? undefined : ""}
      className="contents"
    >
      {children}
    </div>
  );
}
