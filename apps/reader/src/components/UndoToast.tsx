import { showLiftToast } from "@/components/ui/lift-toast";
import { UNDO_SECONDS, UndoCountdown } from "@workbench/elements/toast";
import { Check } from "lucide-react";

// The countdown is Workbench's, shared with Arctic for the web
// (packages/elements/src/toast.tsx). The notes island shows the same ring.
export { UNDO_SECONDS, UndoCountdown };

/** How long a toast that says the change was undone stays. */
const DONE_MS = 1600;

/** One toast offering Undo, for as long as it is on screen. */
export type UndoToast = {
  /** Whether Undo is still on offer: the countdown has not run out, the toast
   * was not sent away, and the change was not undone. */
  readonly offering: boolean;
  /** Takes in another change: new words, and the countdown starts again. */
  update: (message: string) => void;
  /** The change was undone. The same toast says so with a check and leaves.
   * With the toast gone, a short one says it. */
  done: (message?: string) => void;
  dismiss: () => void;
};

/** Shows a toast with Undo and its countdown. The action is already saved:
 * the timeout ends the offer, not the change. Pointing at the toast, focus
 * in it, or a hidden tab holds the count. The toast keeps its identity:
 * `update` and `done` change it in place rather than showing another. */
export function showUndoToast({
  message,
  onUndo,
  onEnd,
  seconds = UNDO_SECONDS,
}: {
  message: string;
  onUndo: () => void;
  /** The offer ended: the countdown ran out, or the toast was dismissed. */
  onEnd?: () => void;
  seconds?: number;
}): UndoToast {
  let offering = true;
  const end = () => {
    if (!offering) return;
    offering = false;
    onEnd?.();
  };
  const undo = { onUndo, onEnd: end, seconds };
  const shown = showLiftToast({ message, undo });
  return {
    get offering() {
      return offering;
    },
    update(next) {
      if (offering) shown.update({ message: next, undo });
    },
    done(next = "Restored") {
      end();
      const restored = {
        message: next,
        icon: Check,
        undo: undefined,
        duration: DONE_MS,
      };
      if (shown.showing) shown.update(restored);
      else showLiftToast(restored);
    },
    dismiss: shown.dismiss,
  };
}
