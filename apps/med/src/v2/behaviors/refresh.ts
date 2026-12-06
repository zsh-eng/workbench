/** When the window reads data again, and which read marks it sends. No React or DOM. */

/**
 * How long to wait before the next read of data that changed: no time for the
 * first read, then at most one read each `pause`. It is not a debounce: a
 * stream of changes still gets a read each pause, and so does the last change.
 */
export function refreshDelay(lastReadAt: number | null, now: number, pause: number): number {
  return lastReadAt === null ? 0 : Math.max(0, lastReadAt + pause - now);
}

/** The fields of a thread that the read mark uses. */
export interface SeenSubject {
  readonly working: boolean;
  readonly updatedAt: number;
  /** The newest change that the host has as seen. */
  readonly seen?: number;
}

/**
 * The read mark to send for the thread on screen, or null for none. A thread
 * that works gets no mark, as the unread rule leaves it out. A change that
 * the user marked unread stays unread. A mark goes once for each change:
 * `sentAt` is the mark that this window sent last for the thread.
 */
export function seenMarkToSend(
  thread: SeenSubject,
  markedUnreadAt: number | undefined,
  sentAt: number | undefined,
): number | null {
  if (thread.working) return null;
  if (markedUnreadAt === thread.updatedAt) return null;
  if (thread.seen !== undefined && thread.updatedAt <= thread.seen) return null;
  if (sentAt === thread.updatedAt) return null;
  return thread.updatedAt;
}
