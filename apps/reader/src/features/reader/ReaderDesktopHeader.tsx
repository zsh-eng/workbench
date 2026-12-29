import { Button } from "@/components/ui/button";
import { Search, ChevronLeft, PanelRight } from "lucide-react";
import { motion } from "motion/react";
import { FullscreenButton } from "./FullscreenRow";
import { ReaderDesktopToolbar } from "./ReaderDesktopToolbar";
import { MOTION } from "@/lib/motion";
import type { ReaderHeaderProps } from "./ReaderHeader";

const CHROME_BUTTON_CLASS_NAME =
  "size-9 rounded-xl text-muted-foreground transition-[color,background-color,transform,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary/70 hover:text-foreground active:scale-95 motion-reduce:active:scale-100 aria-pressed:bg-secondary/70 aria-pressed:text-foreground";

type ReaderDesktopHeaderProps = Omit<ReaderHeaderProps, "isMobile">;

/** Desktop controls fade in place. Mobile keeps its sliding header. */
export function ReaderDesktopHeader({
  earlierTools,
  chromeVisible,
  accessory,
  chromeSurfaceProps,
  bookTitle,
  backLabel = "Library",
  onBackToLibrary,
  isMenuOpen,
  onOpenMenu,
  onFind,
  toolsTriggerRef,
}: ReaderDesktopHeaderProps) {
  const visible = chromeVisible || Boolean(accessory);
  return (
    <motion.header
      data-reader-header="desktop"
      data-reader-bar-shown={visible ? "" : undefined}
      className="absolute inset-x-0 top-0 z-20 bg-background/88 backdrop-blur-xl"
      initial={false}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={MOTION.desktopChromeFade}
      inert={!visible}
      aria-hidden={!visible}
      {...chromeSurfaceProps}
      style={{
        paddingTop: "env(safe-area-inset-top)",
        pointerEvents: visible ? "auto" : "none",
      }}
    >
      <ReaderDesktopToolbar
        bookTitle={bookTitle}
        navigation={
          <Button
            variant="ghost"
            onClick={onBackToLibrary}
            className="h-9 gap-1 rounded-xl pr-3 pl-2 text-[13px] font-normal text-muted-foreground transition-[color,background-color,transform,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary/70 hover:text-foreground active:scale-95 motion-reduce:active:scale-100"
          >
            <ChevronLeft className="size-4" />
            {backLabel}
          </Button>
        }
        accessory={accessory}
        actions={
          <>
            {earlierTools}
            {onFind && (
              <Button
                variant="ghost"
                size="icon"
                onClick={onFind}
                aria-label="Find in book"
                aria-keyshortcuts="Meta+f Control+f"
                title="Find in book"
                className={CHROME_BUTTON_CLASS_NAME}
              >
                <Search className="size-4" strokeWidth={1.8} />
              </Button>
            )}
            <FullscreenButton className={CHROME_BUTTON_CLASS_NAME} />
            <Button
              ref={toolsTriggerRef}
              variant="ghost"
              size="icon"
              onClick={onOpenMenu}
              aria-label="Open reader tools"
              aria-expanded={isMenuOpen}
              aria-pressed={isMenuOpen}
              className={CHROME_BUTTON_CLASS_NAME}
            >
              <PanelRight className="size-[1.15rem]" />
            </Button>
          </>
        }
      />
    </motion.header>
  );
}
