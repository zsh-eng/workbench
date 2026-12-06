import { HighlightToolbar } from "@/features/reader/shared/HighlightToolbar";
import { ISLAND_SURFACE } from "@/features/reader/shared/island-surface";
import { MobileHighlightBar } from "@/features/reader/shared/MobileHighlightBar";
import { useCompactWindow } from "@/hooks/use-compact-window";
import type {
  AnnotationColor,
  HighlightColor,
} from "@/lib/highlight-constants";
import { MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import type { Tools } from "./LivePage";

/**
 * The live page's tools, the reader's own. They load apart from the home
 * page, which shows none until a selection. Beside the passage for a mouse
 * on a wide window; for a finger, or on a phone, the inks float at the foot
 * of the screen, as the Notes Island holds them in a book. One key for both
 * kinds of tools: from a selection to a mark, the tools move, and do not
 * show twice.
 */
export function LiveTools({
  tools,
  currentColor,
  onChoose,
  onRemove,
  onClose,
}: {
  tools: Tools | null;
  currentColor: HighlightColor | undefined;
  onChoose: (ink: AnnotationColor) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const compact = useCompactWindow();
  const reduceMotion = useReducedMotion();
  // The last tools' kind of press, which the tools keep as they go.
  const [touch, setTouch] = useState(false);
  if (tools && tools.place.touch !== touch) setTouch(tools.place.touch);
  const onDelete = tools?.kind === "mark" ? onRemove : undefined;
  if (!compact && !touch)
    return (
      <AnimatePresence>
        {tools && (
          <HighlightToolbar
            key="tools"
            position={tools.place}
            onColorSelect={onChoose}
            onClose={onClose}
            currentColor={currentColor}
            onDelete={onDelete}
          />
        )}
      </AnimatePresence>
    );
  return (
    <AnimatePresence>
      {tools && (
        <motion.div
          key="tools"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center"
          style={{ paddingBottom: "max(env(safe-area-inset-bottom), 14px)" }}
          initial={{
            opacity: 0,
            transform: reduceMotion ? "none" : "translateY(16px)",
          }}
          animate={{ opacity: 1, transform: "none" }}
          exit={{
            opacity: 0,
            transform: reduceMotion ? "none" : "translateY(12px)",
            transition: MOTION.exit,
          }}
          transition={MOTION.enter}
        >
          <div
            // All of the pill is the tools': a press on its edge keeps them.
            data-selection-tools=""
            className={cn(
              "pointer-events-auto flex h-[52px] items-center rounded-[26px] px-1.5",
              ISLAND_SURFACE,
            )}
          >
            <MobileHighlightBar
              currentColor={currentColor}
              onColorSelect={onChoose}
              onDelete={onDelete}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
