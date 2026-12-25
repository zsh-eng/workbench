import { useCallback, useMemo, useState } from "react";
import type { CommentReplyNotification } from "@/shared/notifications";
import { needsYou, type Thread } from "@/shared/threads";
import { formatRelativeAge } from "@/v2/app/daemon-adapter";
import { useRefresh } from "@/v2/app/use-refresh";
import type { V2NotificationItem } from "@/v2/primitives/SidebarViews";
import { browserFetch } from "@/web/data/live";
import {
  readCommentReplyNotifications,
  setNotificationRead,
  useNotificationReads,
} from "@/web/data/notifications";

/** A change in a thread can be an agent's reply to a comment: one read each ten seconds at most. */
const REPLIES_PAUSE = 10_000;

/** A notification, and the mark that says the user read this version of it. */
interface Entry {
  item: V2NotificationItem;
  /** The key of the mark in the browser's store; it has no version, so a new version replaces the old mark. */
  readKey: string;
  version: string;
}

/**
 * Notifications: the live threads that need the user, and replies to review
 * comments. Replies are read at the start, and again when a thread changes or
 * the Notifications view opens (`viewOpen`). The read marks are in the
 * browser's store that classic Med has (`med:notification-reads:v1`), so they
 * stay after a reload.
 */
export function useNotifications(liveThreads: readonly Thread[], viewOpen: boolean) {
  const [commentReplies, setCommentReplies] = useState<readonly CommentReplyNotification[]>([]);
  const reads = useNotificationReads().read;
  const latestThreadUpdate = useMemo(
    () => liveThreads.reduce((max, t) => Math.max(max, t.updatedAt), 0),
    [liveThreads],
  );
  useRefresh(
    "replies",
    `${latestThreadUpdate}:${viewOpen}`,
    REPLIES_PAUSE,
    (_scope, signal, accept) => {
      void readCommentReplyNotifications(signal, browserFetch)
        .then((replies) => {
          if (accept()) setCommentReplies(replies);
        })
        .catch(() => {});
    },
  );

  const entries = useMemo<Entry[]>(() => {
    const threadEntries: Entry[] = liveThreads
      .filter((t) => needsYou(t))
      .map((t) => {
        const readKey = `v2:needs:${t.id}`;
        const version = String(t.updatedAt);
        return {
          readKey,
          version,
          item: {
            id: `needs:${t.id}:${t.updatedAt}`,
            threadId: t.id,
            title: t.title || "Thread needs input",
            detail:
              t.halt?.detail ??
              (typeof t.turn?.asks === "string" ? t.turn.asks : "Waiting for your response"),
            age: formatRelativeAge(t.updatedAt),
            unread: reads[readKey] !== version,
            kind: "needs-you",
          },
        };
      });
    const replyEntries: Entry[] = commentReplies.map((reply) => {
      const readKey = `v2:reply:${reply.commentId}`;
      return {
        readKey,
        version: reply.answeredAt,
        item: {
          id: `reply:${reply.commentId}:${reply.answeredAt}`,
          threadId: reply.threadId,
          title: reply.threadTitle || "Review comment",
          detail: `${reply.answeredBy} on ${reply.path}:${reply.line} · ${reply.answer}`,
          age: formatRelativeAge(Date.parse(reply.answeredAt)),
          unread: !reply.resolved && reads[readKey] !== reply.answeredAt,
          kind: "reply",
        },
      };
    });
    return [...threadEntries, ...replyEntries];
  }, [liveThreads, commentReplies, reads]);

  const notifications = useMemo(() => entries.map((entry) => entry.item), [entries]);
  const unreadNotifCount = notifications.filter((n) => n.unread).length;

  /** Marks notifications as read by their ids; all of them without ids. */
  const markRead = useCallback(
    (ids?: readonly string[]) => {
      for (const entry of entries) {
        if (!entry.item.unread || (ids && !ids.includes(entry.item.id))) continue;
        setNotificationRead(entry.readKey, entry.version, true);
      }
    },
    [entries],
  );

  return { notifications, unreadNotifCount, markRead };
}

export type Notifications = ReturnType<typeof useNotifications>;
