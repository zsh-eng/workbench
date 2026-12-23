import { DEFAULT_GAP_MS } from "./active-time";
import { subjectKey } from "./session";
import type { TimedSession } from "./stats";

const MIN_VISIT_MS = 20_000;

type ReadingSession = TimedSession & { lastActiveAt?: number };

function lastActive(session: ReadingSession) {
  return Math.max(
    session.startedAt + session.activeMs,
    session.lastActiveAt ?? -Infinity,
  );
}

/**
 * Skip accidental opens. A short return to the same book or article adds
 * time to the nearest full visit within three minutes. Its start time and
 * identity stay with the full visit, even across midnight. Apply before
 * selecting a date range. Never write these derived times back to storage.
 */
export function readingVisits<T extends ReadingSession>(
  sessions: readonly T[],
  now: number,
): T[] {
  const subjects = new Map<string, T[]>();
  for (const session of sessions) {
    if (!(session.activeMs > 0 && session.startedAt <= now)) continue;
    const key = subjectKey(session.subject);
    const rows = subjects.get(key);
    if (rows) rows.push(session);
    else subjects.set(key, [session]);
  }

  const visits: T[] = [];
  for (const rows of subjects.values()) {
    rows.sort((a, b) => a.startedAt - b.startedAt);
    // The last full visit to end may span a shorter one on another device.
    // Compare original times so that short visits cannot extend the window.
    let previous: T | undefined;
    let previousEnd = -Infinity;
    let pending: T[] = [];
    function attachShortVisits(next?: T) {
      for (const row of pending) {
        const before = Math.max(0, row.startedAt - previousEnd);
        const after = next
          ? Math.max(0, next.startedAt - lastActive(row))
          : Infinity;
        const nearest = before <= after ? previous : next;
        if (nearest && Math.min(before, after) <= DEFAULT_GAP_MS) {
          nearest.activeMs += row.activeMs;
        }
      }
      pending = [];
    }

    for (const row of rows) {
      if (row.activeMs < MIN_VISIT_MS) {
        pending.push(row);
        continue;
      }
      const visit = { ...row };
      visits.push(visit);
      attachShortVisits(visit);
      const end = lastActive(row);
      if (end >= previousEnd) {
        previous = visit;
        previousEnd = end;
      }
    }
    attachShortVisits();
  }
  return visits;
}
