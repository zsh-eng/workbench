import * as stylex from "@stylexjs/stylex";
import { Button } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { radius, tokens } from "@/v2/theme/tokens.stylex";

export interface V2NotificationItem {
  readonly id: string;
  readonly threadId: string;
  readonly title: string;
  readonly detail: string;
  readonly age: string;
  readonly unread: boolean;
  readonly kind: "needs-you" | "reply" | "review";
}

export interface NotificationsViewProps {
  items: readonly V2NotificationItem[];
  onBack: () => void;
  onSelect: (item: V2NotificationItem) => void;
  onMarkAllRead?: () => void;
}

export function NotificationsView({
  items,
  onBack,
  onSelect,
  onMarkAllRead,
}: NotificationsViewProps) {
  const unreadCount = items.filter((item) => item.unread).length;

  return (
    <div data-slot="v2-notifications-view" {...stylex.props(styles.view)}>
      <div {...stylex.props(styles.header)}>
        <Button variant="ghost" xstyle={styles.back} onClick={onBack}>
          <V2Icon name="arrow-left" size={14} />
          <span {...stylex.props(styles.backLabel)}>Threads</span>
        </Button>
        {unreadCount > 0 && onMarkAllRead && (
          <Button variant="ghost" xstyle={styles.markAllRead} onClick={onMarkAllRead}>
            Mark all read
          </Button>
        )}
      </div>

      <div {...stylex.props(styles.list)}>
        {items.length === 0 ? (
          <div {...stylex.props(styles.empty)}>All caught up.</div>
        ) : (
          items.map((item) => (
            <Button
              key={item.id}
              variant="ghost"
              data-slot="v2-notification-row"
              xstyle={styles.notification}
              onClick={() => onSelect(item)}
            >
              <div {...stylex.props(styles.notificationHead)}>
                <span {...stylex.props(styles.notificationTitle, text.truncate)}>{item.title}</span>
                <span {...stylex.props(text.num, styles.age)}>{item.age}</span>
                {item.unread && (
                  <span
                    {...stylex.props(styles.dot, item.kind === "needs-you" && styles.dotNeedsYou)}
                  />
                )}
              </div>
              <div {...stylex.props(styles.notificationDetail, text.truncate)}>{item.detail}</div>
            </Button>
          ))
        )}
      </div>
    </div>
  );
}

const styles = stylex.create({
  // Notifications: a header with the way back, then a list that scrolls. Their
  // rows have the thread list's inset, corners and type.
  view: { display: "flex", flexDirection: "column", height: "100%", minHeight: 0 },
  // The way back is a row as wide as the list's rows: its arrow starts where
  // a row's title does, and what the view counts sits at its right end.
  header: { display: "flex", alignItems: "center", gap: 2, paddingBottom: 4 },
  back: {
    flex: "1",
    minWidth: 0,
    height: 32,
    justifyContent: "flex-start",
    gap: 10,
    paddingInline: 10,
    borderRadius: radius.row,
    fontSize: 13,
  },
  backLabel: { flex: "1", textAlign: "left", fontWeight: 500, color: tokens.text },
  list: {
    flex: "1",
    minHeight: 0,
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
  },
  empty: {
    paddingBlock: 10,
    paddingInline: 10,
    fontSize: 12.5,
    lineHeight: 1.5,
    color: tokens.muted,
  },

  // Notifications.
  markAllRead: {
    height: "auto",
    paddingBlock: 2,
    paddingInline: 6,
    borderRadius: 6,
    fontSize: 12,
    fontWeight: 400,
  },
  notification: {
    flexShrink: 0,
    width: "100%",
    height: "auto",
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: radius.row,
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: 2,
    fontWeight: 400,
    textAlign: "left",
  },
  notificationHead: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 },
  // One weight, read or unread: the dot alone tells an unread one.
  notificationTitle: {
    flex: "1",
    minWidth: 0,
    fontSize: 13,
    lineHeight: 1.35,
    color: tokens.text,
  },
  age: { flexShrink: 0, fontSize: 11.5, color: tokens.faint },
  // The thread list's dot, at the same place in the row.
  dot: {
    flexShrink: 0,
    width: 7,
    height: 7,
    marginRight: 3,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
  },
  dotNeedsYou: { boxShadow: `0 0 0 2.5px ${tokens.accentSoft}` },
  notificationDetail: { fontSize: 12, lineHeight: 1.35, color: tokens.muted },
});
