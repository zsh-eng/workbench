import * as stylex from "@stylexjs/stylex";
import type { Dispatch, SetStateAction } from "react";
import type { SidebarView } from "@/v2/app/types";
import type { Archived } from "@/v2/app/use-archived";
import type { Notifications } from "@/v2/app/use-notifications";
import type { ThreadHistory } from "@/v2/app/use-thread-history";
import type { SidebarItem, SidebarListAction, SidebarListState } from "@/v2/behaviors/sidebar-list";
import { Button, IconButton } from "@/v2/primitives/controls";
import { SidebarList } from "@/v2/primitives/SidebarList";
import { ArchivedView, NotificationsView } from "@/v2/primitives/SidebarViews";
import { V2Icon } from "@/v2/theme/icons";
import { radius, tokens } from "@/v2/theme/tokens.stylex";
import { browserFetch } from "@/web/data/live";
import { closeThread, deleteThread, openThread, pinThread, renameThread } from "@/web/data/tabs";

interface LeftSidebarProps {
  view: SidebarView;
  onViewChange: Dispatch<SetStateAction<SidebarView>>;
  /** The threads stream has not answered yet. */
  connecting: boolean;
  sidebar: SidebarListState;
  dispatchSidebar: Dispatch<SidebarListAction>;
  history: ThreadHistory;
  notifications: Notifications;
  archived: Archived;
  /** The main column shows a note: the Notes link holds its active look. */
  noteOpen: boolean;
  onHide: () => void;
  onNewThread: () => void;
  /** `awaitDelivery` keeps the selection for a thread that the stream has not sent yet. */
  onSelectThread: (id: string, awaitDelivery?: boolean) => void;
  onUnreadChange: (item: SidebarItem, unread: boolean) => void;
  onOpenPalette: (pluginId: string) => void;
}

/** The full-height left sidebar: history arrows, top actions, the list, and the bottom links. */
export function LeftSidebar({
  view,
  onViewChange,
  connecting,
  sidebar,
  dispatchSidebar,
  history,
  notifications,
  archived,
  noteOpen,
  onHide,
  onNewThread,
  onSelectThread,
  onUnreadChange,
  onOpenPalette,
}: LeftSidebarProps) {
  return (
    <aside data-slot="v2-left-sidebar" {...stylex.props(styles.sidebar)}>
      {/* The top row, as high as the workspace bar: the toggle, then Back and Forward. */}
      <div {...stylex.props(styles.topRow)}>
        <IconButton shape="pill" aria-label="Hide sidebar" onClick={onHide}>
          <V2Icon name="sidebar-left" size={15} />
        </IconButton>
        <span {...stylex.props(styles.arrows)}>
          <IconButton
            shape="pill"
            aria-label="Back"
            disabled={!history.canGoBack}
            onClick={history.goBack}
          >
            <V2Icon name="arrow-left" size={15} />
          </IconButton>
          <IconButton
            shape="pill"
            aria-label="Forward"
            disabled={!history.canGoForward}
            onClick={history.goForward}
          >
            <V2Icon name="arrow-right" size={15} />
          </IconButton>
        </span>
      </div>

      {/* The top actions: rows like the threads under them. */}
      <Button variant="ghost" xstyle={styles.navRow} onClick={onNewThread}>
        <V2Icon name="plus" size={14} xstyle={styles.navIcon} />
        <span>New</span>
      </Button>
      <Button
        variant="ghost"
        xstyle={[styles.navRow, view === "notifications" && styles.navRowActive]}
        onClick={() => onViewChange((v) => (v === "notifications" ? "threads" : "notifications"))}
      >
        <V2Icon name="bell" size={14} xstyle={styles.navIcon} />
        <span {...stylex.props(styles.navLabel)}>Notifications</span>
        {notifications.unreadNotifCount > 0 && <span {...stylex.props(styles.unreadDot)} />}
      </Button>

      {/* Sidebar body: Threads, Notifications, or Archived */}
      <div {...stylex.props(styles.body)}>
        {view === "notifications" ? (
          <NotificationsView
            items={notifications.notifications}
            onBack={() => onViewChange("threads")}
            onSelect={(item) => {
              notifications.markRead([item.id]);
              onSelectThread(item.threadId);
            }}
            onMarkAllRead={() => notifications.markRead()}
          />
        ) : view === "archived" ? (
          <ArchivedView
            items={archived.archivedItems}
            onBack={() => onViewChange("threads")}
            onRestore={(item) => {
              void openThread(item.id, true, browserFetch)
                .then(() => {
                  archived.setArchivedItems((prev) => prev.filter((x) => x.id !== item.id));
                  onSelectThread(item.id, true);
                })
                .catch(() => {});
            }}
            onDelete={(item) => {
              void deleteThread(item.id, browserFetch)
                .then(() =>
                  archived.setArchivedItems((prev) => prev.filter((x) => x.id !== item.id)),
                )
                .catch(() => {});
            }}
          />
        ) : connecting ? (
          <div {...stylex.props(styles.connecting)}>Connecting to Med…</div>
        ) : (
          <SidebarList
            state={sidebar}
            dispatch={dispatchSidebar}
            onSelect={(item) => onSelectThread(item.id)}
            onPinChange={(item, pinned, index) => {
              void pinThread(item.id, pinned, browserFetch, pinned ? index : undefined).catch(
                () => {},
              );
            }}
            onUnreadChange={onUnreadChange}
            onRename={(item, nextTitle) => {
              void renameThread(item.id, nextTitle, browserFetch).catch(() => {});
            }}
            onArchive={(item) => {
              // The Archived view reads its list when it opens: no read here.
              void closeThread(item.id, {}, browserFetch).catch(() => {});
            }}
            onDelete={(item) => {
              void deleteThread(item.id, browserFetch).catch(() => {});
            }}
          />
        )}
      </div>

      {/* The bottom links: rows too, but quieter. */}
      {(
        [
          {
            icon: "history",
            label: "Archived",
            active: view === "archived",
            run: () => onViewChange((v) => (v === "archived" ? "threads" : "archived")),
          },
          {
            icon: "note",
            label: "Notes",
            active: noteOpen,
            run: () => onOpenPalette("obsidian"),
          },
          {
            icon: "command",
            label: "Commands",
            active: false,
            run: () => onOpenPalette("core"),
          },
          {
            icon: "settings",
            label: "Classic Med",
            active: false,
            run: () => {
              window.location.href = "/";
            },
          },
        ] as const
      ).map((entry) => (
        <Button
          key={entry.label}
          variant="ghost"
          xstyle={[styles.navRow, styles.linkRow, entry.active && styles.navRowActive]}
          onClick={entry.run}
        >
          <V2Icon name={entry.icon} size={15} />
          <span>{entry.label}</span>
        </Button>
      ))}
    </aside>
  );
}

const styles = stylex.create({
  // Classic Med's sidebar: one padded column, 2px between its parts. The
  // hairline at its right edge is a shadow, so the content is the full width.
  sidebar: {
    width: 272,
    flexShrink: 0,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    gap: 2,
    paddingTop: 0,
    paddingInline: 8,
    paddingBottom: 8,
    backgroundColor: tokens.panel,
    boxShadow: `inset -1px 0 0 0 ${tokens.line}`,
  },
  topRow: {
    height: 36,
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
    color: tokens.muted,
  },
  // Back and Forward touch.
  arrows: { display: "inline-flex", flexShrink: 0 },
  // A row keeps its colour when it is hovered and takes the button's hover
  // fill. The open one holds a firmer fill, hovered or not.
  navRow: {
    flexShrink: 0,
    height: 32,
    paddingBlock: 1,
    paddingInline: 10,
    borderRadius: radius.row,
    justifyContent: "flex-start",
    gap: 10,
    fontSize: 13,
    fontWeight: 400,
    color: tokens.text,
  },
  navRowActive: { backgroundColor: tokens.fillStrong },
  navIcon: { color: tokens.muted },
  navLabel: { flex: "1", textAlign: "left" },
  // Its right edge is 13px from the row's, as a thread row's dot is.
  unreadDot: {
    flexShrink: 0,
    width: 7,
    height: 7,
    marginRight: 3,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
  },
  // The scrollbar is at the sidebar's edge; the rows keep the 8px inset.
  body: {
    flex: "1",
    minHeight: 0,
    overflowY: "auto",
    marginInline: -8,
    paddingBlock: 0,
    paddingInline: 8,
  },
  // In the place of the list's first section label.
  connecting: {
    marginTop: 18,
    marginInline: 10,
    fontSize: 12.5,
    lineHeight: 1.5,
    color: tokens.muted,
  },
  linkRow: { color: tokens.muted },
});
