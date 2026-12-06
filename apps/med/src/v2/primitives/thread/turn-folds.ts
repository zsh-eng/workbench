import { useCallback, useMemo, useState, type RefObject } from "react";
import type { ScrollAnchorState } from "@/v2/behaviors/scroll-anchor";
import { extractTurnSearchText, type SessionTurn } from "@/v2/behaviors/stream-store";
import { foldTurn } from "@/v2/behaviors/turn-work";
import { useHeldRow } from "@/v2/primitives/thread/use-thread-scroll";

/**
 * The open folds of a thread's turns: the reader toggles them, and Find
 * opens the fold that holds its current match.
 */
export function useTurnFolds({
  turns,
  anchor,
  activeMatchTurnId,
  liveTurnId,
  scrollRef,
}: {
  turns: readonly SessionTurn[];
  anchor: ScrollAnchorState;
  activeMatchTurnId: string | undefined;
  liveTurnId: string | undefined;
  scrollRef: RefObject<HTMLElement | null>;
}) {
  // Which folds are open, by turn. A fold stays as the reader left it while
  // its turn is out of the virtual window.
  const [openFolds, setOpenFolds] = useState<Readonly<Record<string, boolean>>>({});

  // Find: a match inside folded work opens that fold when its turn becomes
  // the current match, in the same render, so the view scrolls to the open
  // turn. The fold then stays open until the reader folds it.
  const revealFoldId = useMemo(() => {
    const needle = anchor.findQuery.trim().toLowerCase();
    if (!anchor.findOpen || !needle || !activeMatchTurnId) return undefined;
    const turn = turns.find((candidate) => candidate.id === activeMatchTurnId);
    if (!turn) return undefined;
    const { work } = foldTurn(turn, turn.id === liveTurnId);
    const inWork = extractTurnSearchText({ ...turn, blocks: work })
      .toLowerCase()
      .includes(needle);
    return work.length > 0 && inWork ? turn.id : undefined;
  }, [anchor.findOpen, anchor.findQuery, activeMatchTurnId, turns, liveTurnId]);
  const [revealedFoldId, setRevealedFoldId] = useState<string | undefined>(undefined);
  if (revealFoldId !== revealedFoldId) {
    setRevealedFoldId(revealFoldId);
    if (revealFoldId !== undefined && !openFolds[revealFoldId]) {
      setOpenFolds({ ...openFolds, [revealFoldId]: true });
    }
  }

  // A fold changes its turn's height. The row that the reader clicked keeps
  // its place: its top is read before the change and compared after it.
  // Folding near the thread's end leaves the thread shorter than the view
  // needs, so the column keeps that height (`heldHeight`) until the reader
  // scrolls up from it or new content fills it.
  const { hold, heldHeight, setHeldHeight } = useHeldRow(scrollRef, openFolds);
  const toggleFold = useCallback(
    (turnId: string, row: HTMLElement) => {
      hold(row);
      setOpenFolds((prev) => ({ ...prev, [turnId]: !prev[turnId] }));
    },
    [hold],
  );

  return { openFolds, toggleFold, heldHeight, setHeldHeight };
}
