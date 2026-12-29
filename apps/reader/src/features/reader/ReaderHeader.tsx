import { Button } from "@/components/ui/button";
import { Search, ChevronLeft, MoreHorizontal, PanelRight } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { ReaderChromeSurfaceProps } from "./chrome";
import { MOTION } from "@/lib/motion";
import { FullscreenButton } from "./FullscreenRow";
import { ReaderDesktopHeader } from "./ReaderDesktopHeader";

// A 32 px control with a 44 px touch target. The inset stays on the button.
const CHROME_BUTTON_CLASS_NAME =
  "size-8 rounded-full border border-border/70 bg-background/70 text-muted-foreground transition-[color,background-color,transform,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-background hover:text-foreground";

export interface ReaderHeaderProps {
  chromeVisible: boolean;
  earlierTools?: ReactNode;
  accessory?: ReactNode;
  chromeSurfaceProps?: ReaderChromeSurfaceProps;
  bookTitle: string;
  isMobile: boolean;
  backLabel?: "Library" | "Highlights" | "Journal";
  onBackToLibrary: () => void;
  isMenuOpen: boolean;
  onOpenMenu: () => void;
  onFind?: () => void;
  /** The desktop tools trigger, where closing the tools sidebar returns focus. */
  toolsTriggerRef?: Ref<HTMLButtonElement>;
}

export function ReaderHeader({
  earlierTools,
  chromeVisible,
  accessory,
  chromeSurfaceProps,
  bookTitle,
  isMobile,
  backLabel = "Library",
  onBackToLibrary,
  isMenuOpen,
  onOpenMenu,
  onFind,
  toolsTriggerRef,
}: ReaderHeaderProps) {
  if (!isMobile) {
    return (
      <ReaderDesktopHeader
        earlierTools={earlierTools}
        chromeVisible={chromeVisible}
        accessory={accessory}
        chromeSurfaceProps={chromeSurfaceProps}
        bookTitle={bookTitle}
        backLabel={backLabel}
        onBackToLibrary={onBackToLibrary}
        isMenuOpen={isMenuOpen}
        onOpenMenu={onOpenMenu}
        onFind={onFind}
        toolsTriggerRef={toolsTriggerRef}
      />
    );
  }

  return (
    <>
      <motion.header
        data-reader-header="mobile"
        initial={false}
        data-reader-bar-shown={chromeVisible ? "" : undefined}
        className="absolute inset-x-0 top-0 z-20 bg-background/88 backdrop-blur-xl"
        animate={{ y: chromeVisible ? "0px" : "-100%" }}
        transition={{
          y: chromeVisible ? MOTION.chromeEnter : MOTION.chromeExit,
        }}
        {...chromeSurfaceProps}
        style={{
          paddingTop: "env(safe-area-inset-top)",
          pointerEvents: chromeVisible ? "auto" : "none",
        }}
      >
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border/70"
          aria-hidden="true"
        />
        <div className="relative z-10 mx-auto grid h-14 max-w-7xl grid-cols-[minmax(76px,1fr)_minmax(0,auto)_minmax(76px,1fr)] has-[>div:last-child>button:nth-child(3)]:grid-cols-[minmax(76px,1fr)_minmax(0,auto)_minmax(116px,1fr)] items-center px-3 sm:px-4">
          {/* Zone 1 — Left: mobile reader navigation or desktop sidebar space. */}
          <div className="flex items-center gap-3">
            {isMobile && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onBackToLibrary}
                aria-label={"Back to " + backLabel.toLowerCase()}
                press="icon"
                className="relative size-8 rounded-full before:absolute before:-inset-1.5"
                faceClassName={CHROME_BUTTON_CLASS_NAME}
              >
                <ChevronLeft className="size-4" />
              </Button>
            )}
            {earlierTools}
          </div>

          {/* Zone 2 — Center: Book title, under the prompt while one shows */}
          <p
            className={`max-w-[min(64vw,36rem)] truncate px-4 text-center font-serif text-[16px] italic text-muted-foreground transition-opacity duration-150 ${accessory ? "opacity-0" : ""}`}
          >
            {bookTitle}
          </p>

          {/* Zone 3 — Right: mobile launcher or desktop sidebar trigger. */}
          <div className="flex items-center justify-end gap-2.5">
            {onFind && !accessory && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onFind}
                aria-label="Find in book"
                aria-keyshortcuts="Meta+f Control+f"
                title="Find in book"
                press="icon"
                className="relative size-8 rounded-full before:absolute before:-inset-1.5"
                faceClassName={CHROME_BUTTON_CLASS_NAME}
              >
                <Search className="size-4" strokeWidth={1.8} />
              </Button>
            )}
            <FullscreenButton
              className={`relative before:absolute before:-inset-[7px] ${CHROME_BUTTON_CLASS_NAME}`}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onOpenMenu}
              aria-label="Open reader tools"
              aria-expanded={isMenuOpen}
              aria-pressed={isMobile ? undefined : isMenuOpen}
              press="icon"
              className="relative size-8 rounded-full before:absolute before:-inset-1.5"
              faceClassName={CHROME_BUTTON_CLASS_NAME}
            >
              {isMobile ? <MoreHorizontal className="size-4" /> : <PanelRight className="size-4" />}
            </Button>
          </div>
        </div>
      </motion.header>

      {/* A prompt keeps one place at the top edge: it does not ride the
        sliding chrome, so a tap that toggles the chrome cannot move it. */}
      <AnimatePresence initial={false}>
        {accessory && (
          <motion.div
            key="top-prompt"
            className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-14 *:pointer-events-auto"
            style={{ paddingTop: "calc(env(safe-area-inset-top) + 8px)" }}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0, transition: MOTION.enter }}
            exit={{ opacity: 0, transition: MOTION.exit }}
          >
            {accessory}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
