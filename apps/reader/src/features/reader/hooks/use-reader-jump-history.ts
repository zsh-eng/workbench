import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getRuntimeStorage } from "@/features/sync-lab/runtime";
import type { ContentAnchor, SpreadIntent } from "@/lib/pagination-v2";
import { EMPTY_READER_HISTORY, historyIntent, ReaderJumpHistoryController } from "../jump-history";
import { loadReaderJumpHistory, saveReaderJumpHistory } from "../data/jump-history-storage";

import { advanceTrail, quietTrail } from "../return-trail";
import { QUIET_HISTORY, updateHistoryPresentation } from "../history-presentation";

/** A book-scoped controller. Worker results update it directly, before React
 * can batch renders, so intermediate confirmed jumps are not lost.
 */
export function useReaderJumpHistory(
  bookId: string,
  sourceFileId: string,
  dateAdded?: number,
  temporary = false,
) {
  const [initiallyTemporary] = useState(temporary);
  const owner = useMemo(() => {
    let initial: ReturnType<typeof loadReaderJumpHistory> = EMPTY_READER_HISTORY;
    try {
      initial = loadReaderJumpHistory(getRuntimeStorage(), bookId, sourceFileId, dateAdded);
    } catch {
      /* Storage can be unavailable; navigation still works in memory. */
    }
    const controller = new ReaderJumpHistoryController(initial);
    // A highlight visit has a fully navigable trail in memory. Its cursor
    // cannot become the next opening anchor without an explicit handover.
    let privateTrail = initiallyTemporary;
    let ignoredHandoff = initial.ignoredHandoff;
    // Keep Find in the live Back trail, but reopen at the pre-search visit.
    // Resolve by identity since grouping and trimming can shift indices.
    let resumeVisit = initial.entries[initial.cursor];
    function persist() {
      if (privateTrail || !bookId || !sourceFileId) return;
      const history = controller.getSnapshot();
      const cursor = resumeVisit ? history.entries.indexOf(resumeVisit) : -1;
      if (cursor < 0 && history.entries.length) return;
      try {
        saveReaderJumpHistory(
          getRuntimeStorage(),
          bookId,
          sourceFileId,
          { ...history, cursor, ignoredHandoff },
          dateAdded,
        );
      } catch (error) {
        console.warn("Could not save Reader jump history", error);
      }
    }
    const listeners = new Set<() => void>();
    let snapshot = {
      history: initial,
      presentation: QUIET_HISTORY,
      trail: quietTrail,
      finding: false,
    };
    const notify = () => listeners.forEach((listener) => listener());
    return {
      getSnapshot: () => snapshot,
      adopt() {
        if (!privateTrail) return;
        privateTrail = false;
        if (snapshot.history !== initial) persist();
      },
      setExpanded(expanded: boolean) {
        if (snapshot.presentation.expanded === expanded) return;
        snapshot = {
          ...snapshot,
          presentation: { ...snapshot.presentation, expanded },
        };
        notify();
      },
      controller,
      ignoredHandoff,
      ignoreHandoff(version: string) {
        ignoredHandoff = version;
        persist();
      },
      pendingOrigin: initial.pendingOrigin,
      initialAnchor: controller.getSnapshot().entries[controller.getSnapshot().cursor]?.anchor,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      restoreOrigin(anchor: ContentAnchor) {
        if (initial.entries.length && !initial.pendingOrigin) return;
        const history = controller.prependOrigin(anchor);
        if (history === snapshot.history) return;
        snapshot = { ...snapshot, history };
        persist();
        notify();
      },
      record(
        anchor: ContentAnchor,
        intent: SpreadIntent,
        exact = false,
        steps = 1,
        pendingOrigin?: typeof initial.pendingOrigin,
      ) {
        if (!bookId || !sourceFileId) return;
        const previous = controller.getSnapshot();
        const next = controller.record(anchor, intent, exact, pendingOrigin);
        const presentation = updateHistoryPresentation(
          snapshot.presentation,
          previous,
          next,
          intent,
        );
        // Reflow can replace the current spread long after the jump.
        // A private trail already isolates all jumps until Read from here,
        // which adopts the visible visit even if it came from Find.
        const finding =
          intent.kind === "jump"
            ? !privateTrail && intent.source === "search"
            : intent.kind === "linear" || intent.kind === "history"
              ? false
              : snapshot.finding;
        if (
          next === previous &&
          presentation === snapshot.presentation &&
          finding === snapshot.finding
        )
          return;
        const wasFinding = snapshot.finding;
        if (!finding) resumeVisit = next.entries[next.cursor];
        snapshot = {
          finding,
          history: next,
          presentation,
          trail: advanceTrail(snapshot.trail, previous, next, intent, steps),
        };
        if (next !== previous || (wasFinding && !finding)) persist();
        notify();
      },
    };
  }, [bookId, sourceFileId, dateAdded, initiallyTemporary]);
  useLayoutEffect(() => {
    if (!temporary) owner.adopt();
  }, [owner, temporary]);
  const snapshot = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const select = useCallback(
    (
      targetIndex: number,
      navigate: (anchor: ContentAnchor, options: { intent: SpreadIntent }) => void,
    ) => {
      const target = owner.controller.getSnapshot().entries[targetIndex];
      if (target)
        navigate(target.anchor, {
          intent: historyIntent(target, targetIndex),
        });
    },
    [owner],
  );
  // A scrub along the trail shows a visit without taking it, then puts the
  // reader back at the current visit if the finger lets go there.
  const preview = useCallback(
    (
      targetIndex: number,
      navigate: (anchor: ContentAnchor, options: { intent: SpreadIntent }) => void,
    ) => {
      const target = owner.controller.getSnapshot().entries[targetIndex];
      if (target)
        navigate(target.anchor, {
          intent: { kind: "preview", source: "history" },
        });
    },
    [owner],
  );
  const restore = useCallback(
    (navigate: (anchor: ContentAnchor, options: { intent: SpreadIntent }) => void) => {
      const { entries, cursor } = owner.controller.getSnapshot();
      const current = entries[cursor];
      if (current) navigate(current.anchor, { intent: { kind: "restore" } });
    },
    [owner],
  );
  const go = useCallback(
    (
      direction: "back" | "forward",
      navigate: (anchor: ContentAnchor, options: { intent: SpreadIntent }) => void,
    ) => {
      const target = owner.controller.getReturnTarget(direction);
      if (target) navigate(target.anchor, { intent: target.intent });
    },
    [owner],
  );
  return {
    state: snapshot.history,
    finding: snapshot.finding,
    trail: snapshot.trail,
    presentation: snapshot.presentation,
    setExpanded: owner.setExpanded,
    select,
    preview,
    restore,
    initialAnchor: owner.initialAnchor,
    ignoredHandoff: owner.ignoredHandoff,
    ignoreHandoff: owner.ignoreHandoff,
    pendingOrigin: owner.pendingOrigin,
    record: owner.record,
    restoreOrigin: owner.restoreOrigin,
    endGroup: owner.controller.endGroup,
    go,
  };
}
