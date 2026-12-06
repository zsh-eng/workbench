import * as stylex from "@stylexjs/stylex";
import { useMemo, useState } from "react";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { Button, IconButton } from "@/v2/primitives/controls";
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

export interface ArchivedViewProps {
  items: readonly SidebarItem[];
  onBack: () => void;
  onRestore: (item: SidebarItem) => void;
  onDelete?: (item: SidebarItem) => void;
}

export function ArchivedView({ items, onBack, onRestore, onDelete }: ArchivedViewProps) {
  const [query, setQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.repoName.toLowerCase().includes(q) ||
        (item.branch ?? "").toLowerCase().includes(q),
    );
  }, [items, query]);

  return (
    <div data-slot="v2-archived-view" {...stylex.props(styles.view)}>
      <div {...stylex.props(styles.header)}>
        <Button variant="ghost" xstyle={styles.back} onClick={onBack}>
          <V2Icon name="arrow-left" size={14} />
          <span {...stylex.props(styles.backLabel)}>Threads</span>
          <span {...stylex.props(styles.count)}>{items.length}</span>
        </Button>
      </div>

      <div {...stylex.props(styles.filter)}>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter archived…"
          aria-label="Filter archived threads"
          {...stylex.props(styles.filterInput)}
        />
      </div>

      <div {...stylex.props(styles.list)}>
        {filtered.length === 0 ? (
          <div {...stylex.props(styles.empty)}>
            {items.length === 0 ? "No archived threads." : "No matching archived threads."}
          </div>
        ) : (
          filtered.map((item) => (
            <div key={item.id} data-slot="v2-archived-row" {...stylex.props(styles.archived)}>
              <div {...stylex.props(styles.archivedText)}>
                <div {...stylex.props(styles.archivedTitle, text.truncate)}>{item.title}</div>
                <div {...stylex.props(styles.archivedSource, text.truncate)}>
                  {item.repoName}
                  {item.branch ? ` · ${item.branch}` : ""}
                </div>
              </div>
              <Button
                variant="ghost"
                xstyle={styles.archivedAction}
                onClick={() => onRestore(item)}
              >
                Restore
              </Button>
              {onDelete &&
                (confirmDeleteId === item.id ? (
                  <Button
                    variant="ghost"
                    xstyle={[styles.archivedAction, styles.archivedConfirmDelete]}
                    onClick={() => {
                      setConfirmDeleteId(null);
                      onDelete(item);
                    }}
                    onBlur={() => setConfirmDeleteId(null)}
                  >
                    Delete?
                  </Button>
                ) : (
                  <IconButton
                    aria-label={`Delete ${item.title}`}
                    xstyle={styles.archivedDelete}
                    onClick={() => setConfirmDeleteId(item.id)}
                  >
                    <V2Icon name="x" size={11} />
                  </IconButton>
                ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

const styles = stylex.create({
  // Both views: a header with the way back, then a list that scrolls. Their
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

  // Archived threads.
  count: { fontSize: 12, fontWeight: 400, color: tokens.faint },
  filter: { paddingBottom: 6 },
  filterInput: {
    width: "100%",
    height: 28,
    paddingBlock: 0,
    paddingInline: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontSize: 12.5,
    fontFamily: "inherit",
    outline: "none",
  },
  archived: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: radius.row,
  },
  archivedText: { flex: "1", minWidth: 0 },
  archivedTitle: { fontSize: 13, lineHeight: 1.35, color: tokens.text },
  archivedSource: { marginTop: 2, fontSize: 12, lineHeight: 1.35, color: tokens.muted },
  archivedAction: { height: 24, paddingInline: 7, fontSize: 12 },
  archivedConfirmDelete: { color: tokens.red },
  archivedDelete: { width: 22, height: 22, color: tokens.faint },
});
