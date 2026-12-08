import { showUndoToast } from "@/components/UndoToast";
import { ReadingStatusChangeMessage } from "@/components/ReadingStatusChangeMessage";
import { Button } from "@/components/ui/button";
import {
  IslandNotice,
  type IslandNoticeState,
} from "@/features/reader/NotesIsland";
import { ISLAND_SURFACE } from "@/features/reader/shared/island-surface";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { SamplePage } from "./SamplePage";

export const TOAST_STATES = [
  { id: "undo", label: "Undo toast" },
  { id: "status", label: "Status saved" },
  { id: "finished", label: "Finished" },
  { id: "error", label: "Error" },
  { id: "two-lines", label: "Two lines" },
  { id: "island-undo", label: "Island Undo" },
  { id: "island-saved", label: "Island saved" },
] as const;

const NOTICE_MS = 1300;
const UNDO_NOTICE_MS = 8000;

/**
 * Feedback after an action: toasts on both devices, and the Notes Island
 * notice on phones. Each choice plays once; "Show again" replays it.
 */
export function ToastSpecimen({
  state,
  nonce,
}: {
  state: string;
  nonce: number;
}) {
  const isMobile = useIsMobile() ?? false;
  const [replays, setReplays] = useState(0);
  const [dismissedRun, setDismissedRun] = useState<string | null>(null);
  const island = state.startsWith("island-");
  const undo = state === "island-undo";
  const runId = `${state}:${nonce}:${replays}`;
  const notice: IslandNoticeState | null =
    island && dismissedRun !== runId
      ? {
          key: (undo ? 1 : 2) + (nonce * 1000 + replays) * 4,
          label: undo ? "Note deleted" : "Note saved",
          color: undo ? undefined : "green",
          undo: undo ? () => setDismissedRun(runId) : undefined,
        }
      : null;

  useEffect(() => {
    toast.dismiss();
    if (state === "undo") {
      const shown = showUndoToast({
        message: "Note deleted",
        onUndo: () => shown.done(),
      });
      return shown.dismiss;
    }
    if (state === "status")
      toast.success(
        <ReadingStatusChangeMessage previousStatus={null} status="reading" />,
      );
    if (state === "finished")
      toast.success(
        <ReadingStatusChangeMessage
          previousStatus="reading"
          status="finished"
        />,
        {
          duration: 8000,
          action: { label: "Back to library", onClick: () => {} },
        },
      );
    if (state === "error") toast.error("Could not copy the text.");
    if (state === "two-lines")
      toast.error("Couldn’t open Activity.", {
        description: "Reload to try again.",
        duration: 8000,
        action: { label: "Reload", onClick: () => {} },
      });
    if (!island) return;
    const timer = window.setTimeout(
      () => setDismissedRun(runId),
      undo ? UNDO_NOTICE_MS : NOTICE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [state, nonce, replays, island, undo, runId]);

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage />
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 bg-gradient-to-t from-background via-background/90 to-transparent px-6 pt-16",
          // A toast has the bottom edge: the button stands clear above it.
          island
            ? "pb-[max(env(safe-area-inset-bottom),1.5rem)]"
            : "pb-[calc(env(safe-area-inset-bottom)+5.5rem)]",
        )}
      >
        {island && !isMobile && (
          <p className="text-center text-sm text-muted-foreground">
            The Notes Island is on phones only. Desktop shows a toast.
          </p>
        )}
        {notice && isMobile && (
          <div className={cn("rounded-full", ISLAND_SURFACE)}>
            <IslandNotice notice={notice} onUndo={() => notice.undo?.()} />
          </div>
        )}
        <Button
          variant="secondary"
          className="rounded-full"
          onClick={() => setReplays((count) => count + 1)}
        >
          Show again
        </Button>
      </div>
    </div>
  );
}
