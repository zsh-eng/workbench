import { MessageSquarePlus } from "lucide-react";
import { useCompactWindow } from "@/hooks/use-compact-window";
import { CopyFeedbackIcon } from "@/components/ui/copy-feedback-icon";
import {
  HIGHLIGHT_COLORS,
  type AnnotationColor,
} from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";
import { MOTION } from "@/lib/motion";
import {
  EPUB_HIGHLIGHT_CLASS,
  HIGHLIGHT_TOOLBAR_CLASS,
} from "@/types/reader.types";
import { useHotkey } from "@tanstack/react-hotkeys";
import { Send } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useCopyFeedback } from "@/hooks/use-copy-feedback";

/**
 * The rail: one frosted pill, 44 px across, centred in a landscape
 * tablet's 48 px outer margin so it stays off the ends of the lines.
 */
const RAIL =
  "top-1/2 items-center rounded-full border border-border/70 bg-background/80 p-[5px] shadow-[0_8px_28px_color-mix(in_srgb,var(--foreground)_16%,transparent)] backdrop-blur-xl";
/** A rail's circle: still big for a thumb. */
const RAIL_BUTTON = "size-8";

interface HighlightToolbarProps {
  /**
   * The selection's top centre, and its foot when known. A selection made
   * by touch has the system's own menu over it, so the tools open below.
   */
  position: { x: number; y: number; bottom?: number; touch?: boolean };
  onColorSelect: (color: AnnotationColor) => void;
  onClose: () => void;
  currentColor?: AnnotationColor;
  onDelete?: () => void;
  onAddNote?: () => void;
  /** The passage as Copy writes it, read at the tap. Copy shows with it. */
  textToCopy?: () => string;
  /** Called when user submits a note (creates invisible annotation + note) */
  onNoteSubmit?: (content: string) => void;
  /**
   * "selection": beside the passage, as on a desktop. "rail": big circles,
   * on one pill held still at the right edge, under a right thumb, for a
   * tablet: a
   * passage chosen by touch has the system's menu by it and handles that
   * move it, and tools that followed it would jump with every move.
   */
  placement?: "selection" | "rail";
}

export function HighlightToolbar({
  position,
  onColorSelect,
  onClose,
  currentColor,
  onDelete,
  onAddNote,
  textToCopy,
  onNoteSubmit,
  placement = "selection",
}: HighlightToolbarProps) {
  const rail = placement === "rail";
  const isMobile = useCompactWindow();
  const prefersReducedMotion = useReducedMotion();
  const [noteText, setNoteText] = useState("");
  const { copied, copy } = useCopyFeedback("Couldn’t copy highlight.");
  const inputRef = useRef<HTMLInputElement>(null);
  const isBareDesktopPicker = !rail && !isMobile && !onNoteSubmit;
  const hasCopyAction = Boolean(textToCopy);

  // Calculate position directly to avoid layout thrashing/jumping
  // Vertical layout: colors on top, input bar below
  // Desktop color-only mode follows the compact floating pill used by Papers.
  // A note composer keeps the wider two-row surface.
  // Mobile: ~260px width, ~120px height
  const toolbarWidth = isBareDesktopPicker
    ? (hasCopyAction ? 228 : 172) + (onAddNote ? 40 : 0)
    : isMobile
      ? 260
      : 220;
  const toolbarHeight = isBareDesktopPicker ? 44 : isMobile ? 120 : 88;
  const padding = 12;
  // Below a touch selection, clear of the handle that hangs from its end.
  const handleClearance = 32;

  let x = position.x - toolbarWidth / 2;
  const above = position.y - toolbarHeight - padding;
  const below =
    (position.bottom ?? position.y) +
    (position.touch ? handleClearance : padding);
  let y = position.touch ? below : above;

  // Keep toolbar within viewport
  if (typeof window !== "undefined") {
    const viewportWidth = window.innerWidth;

    // Adjust horizontal position
    if (x < padding) {
      x = padding;
    } else if (x + toolbarWidth > viewportWidth - padding) {
      x = viewportWidth - toolbarWidth - padding;
    }

    // Take the other side when this one has no room.
    if (y === above && y < padding) y = below;
    else if (
      y === below &&
      y + toolbarHeight > window.innerHeight - padding &&
      above >= padding
    )
      y = above;
  }

  const opensBelowSelection = y > position.y;

  const handleCopy = () => {
    const text = textToCopy?.();
    if (text) copy(text);
  };

  // Close toolbar when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // Check if click is inside the toolbar or on an existing highlight (for edit mode)
      if (
        !target.closest(`.${HIGHLIGHT_TOOLBAR_CLASS}`) &&
        !target.closest(`.${EPUB_HIGHLIGHT_CLASS}`)
      ) {
        onClose();
      }
    };

    // Add a small delay to prevent immediate closing
    const timeoutId = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside);
    }, 100);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [onClose]);

  useHotkey("Escape", onClose, {
    conflictBehavior: "allow",
    preventDefault: false,
    requireReset: true,
    stopPropagation: false,
    meta: {
      name: "Close highlight toolbar",
      description: "Dismiss the active highlight controls",
    },
  });

  useHotkey(
    "Mod+Shift+C",
    (event) => {
      if (!hasCopyAction) return;
      event.preventDefault();
      handleCopy();
    },
    {
      requireReset: true,
      stopPropagation: false,
      meta: {
        name: "Copy highlighted text",
        description: "Copy the selected reader text",
      },
    },
  );

  const handleNoteSubmit = () => {
    if (noteText.trim() && onNoteSubmit) {
      onNoteSubmit(noteText.trim());
      setNoteText("");
      onClose();
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleNoteSubmit();
    }
  };

  // The rail slides in from the edge it keeps to, and back out.
  const railOffset = prefersReducedMotion ? 0 : 16;
  const motionProps = rail
    ? {
        initial: { opacity: 0, x: railOffset, y: "-50%" },
        animate: { opacity: 1, x: 0, y: "-50%" },
        exit: {
          opacity: 0,
          x: railOffset,
          y: "-50%",
          transition: MOTION.exit,
        },
        // Over the page's outer margin, as near the edge as a thumb wants.
        style: { right: "max(env(safe-area-inset-right), 2px)" },
      }
    : {
        initial: false as const,
        animate: { opacity: 1, transform: "scale(1)" },
        exit: {
          opacity: 0,
          transform: prefersReducedMotion ? "scale(1)" : "scale(0.98)",
          transition: MOTION.exit,
        },
        style: {
          left: `${x}px`,
          top: `${y}px`,
          width: `${toolbarWidth}px`,
          transformOrigin: opensBelowSelection ? "center top" : "center bottom",
        },
      };

  return (
    <motion.div
      // A press here reads the selection for the action (useReaderAnnotations).
      data-selection-tools=""
      data-placement={placement}
      className={cn(
        "highlight-toolbar fixed z-50 flex flex-col gap-2",
        rail
          ? RAIL
          : isBareDesktopPicker
            ? "rounded-full border border-border bg-popover/95 px-3 py-2 shadow-[0_8px_28px_color-mix(in_srgb,var(--foreground)_14%,transparent)] backdrop-blur-sm"
            : "rounded-2xl border border-border bg-background p-2 shadow-xl",
      )}
      transition={MOTION.enter}
      {...motionProps}
    >
      {/* Color buttons row */}
      <div
        className={cn(
          "flex items-center justify-center",
          rail ? "flex-col gap-1.5" : "gap-3",
        )}
      >
        {HIGHLIGHT_COLORS.map((color) => {
          const handleColorSelect = () => {
            const isRemoveExistingHighlight =
              currentColor && color.name === currentColor && onDelete;
            if (isRemoveExistingHighlight) {
              onDelete();
              return;
            }

            onColorSelect(color.name);
          };

          return (
            <button
              key={color.name}
              onClick={handleColorSelect}
              className={cn(
                "cursor-pointer rounded-full transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95",
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-2",
                "[@media(hover:hover)_and_(pointer:fine)]:hover:scale-110",
                rail
                  ? cn(
                      RAIL_BUTTON,
                      "shadow-inner shadow-foreground/10 focus-visible:ring-offset-background",
                    )
                  : isBareDesktopPicker
                    ? "size-7 shadow-inner shadow-foreground/10 focus-visible:ring-offset-popover"
                    : cn(
                        "border-2 border-background/80 shadow-[0_2px_10px_color-mix(in_srgb,var(--foreground)_18%,transparent)] focus-visible:ring-offset-background",
                        isMobile ? "size-10" : "size-8",
                      ),
                currentColor &&
                  color.name === currentColor &&
                  (rail
                    ? // Its offset is inside the circle: the pill is too
                      // narrow for one outside.
                      "border-2 border-background ring-2 ring-foreground"
                    : isBareDesktopPicker
                      ? "ring-2 ring-foreground ring-offset-2 ring-offset-popover"
                      : "ring-2 ring-foreground ring-offset-2 ring-offset-background"),
              )}
              style={{ backgroundColor: `var(--${color.name}-secondary)` }}
              aria-label={
                currentColor && color.name === currentColor
                  ? "Delete highlight"
                  : `Highlight with ${color.name}`
              }
              title={
                currentColor && color.name === currentColor
                  ? "Delete highlight"
                  : `Highlight with ${color.name}`
              }
            />
          );
        })}

        {(hasCopyAction || (rail && onAddNote)) && (
          <div
            className={rail ? "h-px w-5 bg-border/60" : "h-5 w-px bg-border/50"}
          />
        )}

        {hasCopyAction && (
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy highlighted text"
            title={copied ? "Copied" : "Copy text"}
            className={cn(
              "flex items-center justify-center rounded-full text-muted-foreground",
              rail ? RAIL_BUTTON : "size-7",
              "transition-[color,background-color,transform,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
              "[@media(hover:hover)_and_(pointer:fine)]:hover:scale-110 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
              copied && "text-foreground",
            )}
          >
            <CopyFeedbackIcon
              copied={copied}
              className={rail ? "size-[21px]" : "size-5"}
            />
          </button>
        )}
        {onAddNote && (
          <button
            type="button"
            aria-label="Note on highlight"
            title="Add note"
            onClick={onAddNote}
            className={cn(
              "flex shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
              rail ? RAIL_BUTTON : "size-7",
            )}
          >
            <MessageSquarePlus size={rail ? 21 : 19} />
          </button>
        )}
      </div>

      {/* Note input row */}
      {onNoteSubmit && (
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            onKeyDown={handleKeyPress}
            placeholder="Add a note..."
            className="flex-1 px-3 py-1.5 text-sm rounded-full bg-muted border-0 focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
          <button
            onClick={handleNoteSubmit}
            disabled={!noteText.trim()}
            className={cn(
              "rounded-full p-2 transition-[color,background-color,transform,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95",
              noteText.trim()
                ? "bg-primary text-primary-foreground hover:bg-primary/90"
                : "bg-muted text-muted-foreground cursor-not-allowed",
            )}
            aria-label="Send note"
            title="Add note (creates annotation)"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      )}
    </motion.div>
  );
}
