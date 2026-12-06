import { useEffect, useRef } from "react";
import type { Thread } from "@/shared/threads";
import { seenMarkToSend } from "@/v2/behaviors/refresh";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { browserFetch } from "@/web/data/live";
import { seeThread } from "@/web/data/tabs";

/**
 * The read marks that this window sends to the host. The thread that shows
 * is marked seen when it is idle; a thread that the user marked unread stays
 * unread until they open it again.
 *
 * The effect syncs the host with the shown thread: its changes come from the
 * host's stream, not from an event in this window.
 */
export function useSeenMarks(shown: Thread | undefined) {
  // Threads that the user marked unread (id -> updatedAt): the shown thread does not undo the mark.
  const explicitUnread = useRef(new Map<string, number>());
  // The mark that this window sent last for each thread (id -> updatedAt): a mark goes once.
  const sent = useRef(new Map<string, number>());

  useEffect(() => {
    if (!shown) return;
    const { id } = shown;
    const at = seenMarkToSend(
      { working: shown.state === "working", updatedAt: shown.updatedAt, seen: shown.seen },
      explicitUnread.current.get(id),
      sent.current.get(id),
    );
    if (at === null) return;
    sent.current.set(id, at);
    void seeThread(id, at, browserFetch).catch(() => {
      // The host did not take the mark: the thread's next change sends it again.
      if (sent.current.get(id) === at) sent.current.delete(id);
    });
  }, [shown]);

  return {
    /** The user opened the thread: an unread mark of theirs ends, and the seen mark goes again. */
    visit(id: string) {
      explicitUnread.current.delete(id);
      // Another window can mark the thread unread: a new visit sends its mark again.
      sent.current.delete(id);
    },
    markUnread(item: SidebarItem, unread: boolean) {
      // The mark below replaces the one that the effect sent.
      sent.current.delete(item.id);
      if (unread) explicitUnread.current.set(item.id, item.updatedAt);
      else explicitUnread.current.delete(item.id);
      const seenAt = unread ? Math.max(0, item.updatedAt - 1) : item.updatedAt;
      void seeThread(item.id, seenAt, browserFetch).catch(() => {});
    },
  };
}
