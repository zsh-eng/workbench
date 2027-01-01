import { LoadingText } from "@/v2/primitives/LoadingText";
import { WindowColumn } from "@/v2/app/WindowColumn";
import { newThreadKeys } from "@/web/data/title-bar";
import { Keycaps } from "@/v2/primitives/Keycaps";
import { newThreadButton } from "@/v2/theme/markers.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  useState,
  useSyncExternalStore,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from "react";
import type { ReplyDrafts } from "@/v2/app/reply-drafts";
import { draftTitle, type ThreadDrafts } from "@/v2/app/thread-drafts";
import type { DraftPage } from "@/v2/behaviors/main-mode";
import { text } from "@/v2/theme/shared";
import type { PageName, SidebarView } from "@/v2/app/types";
import type { Notifications } from "@/v2/app/use-notifications";
import type { ThreadHistory } from "@/v2/app/use-thread-history";
import type { SidebarItem, SidebarListAction, SidebarListState } from "@/v2/behaviors/sidebar-list";
import { Button, IconButton } from "@/v2/primitives/controls";
import { SidebarList } from "@/v2/primitives/SidebarList";
import { SidebarToggle } from "@/v2/primitives/SidebarToggle";
import { NotificationsView } from "@/v2/primitives/SidebarViews";
import { V2Icon, type V2IconName } from "@/v2/theme/icons";
import { radius, tokens } from "@/v2/theme/tokens.stylex";
import { browserFetch } from "@/web/data/live";
import { closeThread, deleteThread, pinThread, renameThread } from "@/web/data/tabs";

interface LeftSidebarProps {
  compact: boolean;
  view: SidebarView;
  onViewChange: Dispatch<SetStateAction<SidebarView>>;
  /** The threads stream has not answered yet. */
  connecting: boolean;
  sidebar: SidebarListState;
  dispatchSidebar: Dispatch<SidebarListAction>;
  history: ThreadHistory;
  notifications: Notifications;
  /** The page in the main column, if one shows. */
  page: PageName | null;
  /** Opens a page, or goes back to the thread from it. */
  onTogglePage: (page: PageName) => void;
  onHide: () => void;
  onNewThread: () => void;
  drafts: ThreadDrafts;
  replies: ReplyDrafts;
  onOpenDraft: (page: DraftPage) => void;
  /** `awaitDelivery` keeps the selection for a thread that the stream has not sent yet. */
  onSelectThread: (id: string, awaitDelivery?: boolean) => void;
  onUnreadChange: (item: SidebarItem, unread: boolean) => void;
}

/** The footer's pages, in classic Med's order. Each opens in the main column. */
const FOOTER_PAGES: readonly { page: PageName; icon: V2IconName; label: string }[] = [
  { page: "archived", icon: "history", label: "Archived" },
  { page: "pulls", icon: "pr", label: "Pull requests" },
  { page: "dashboards", icon: "dashboard", label: "Dashboards" },
  { page: "usage", icon: "usage", label: "Usage" },
  { page: "sources", icon: "repo", label: "Sources" },
  { page: "settings", icon: "settings", label: "Settings" },
];

/** The full-height left sidebar: history arrows, top actions, the list, and the bottom links. */
export function LeftSidebar({
  compact,
  view,
  onViewChange,
  connecting,
  sidebar,
  dispatchSidebar,
  history,
  notifications,
  page,
  onTogglePage,
  onHide,
  onNewThread,
  drafts,
  replies,
  onOpenDraft,
  onSelectThread,
  onUnreadChange,
}: LeftSidebarProps) {
  const drafted = useSyncExternalStore(replies.subscribe, replies.threads);
  return (
    <WindowColumn
      kind="threads"
      full={compact}
      xstyle={[styles.sidebar, compact && styles.fullWidth]}
    >
      {/* The top row, as high as the workspace bar: the toggle, then Back and Forward. */}
      <div {...stylex.props(styles.topRow, compact && styles.onlyRow)} data-med-title-row="">
        <SidebarToggle open onToggle={onHide} />
        <span {...stylex.props(styles.arrows)}>
          <IconButton
            shape="pill"
            aria-label="Back"
            keys="Mod+["
            disabled={!history.canGoBack}
            onClick={history.goBack}
          >
            <V2Icon name="arrow-left" size={15} />
          </IconButton>
          <IconButton
            shape="pill"
            aria-label="Forward"
            keys="Mod+]"
            disabled={!history.canGoForward}
            onClick={history.goForward}
          >
            <V2Icon name="arrow-right" size={15} />
          </IconButton>
        </span>
      </div>

      <div {...stylex.props(styles.actions)}>
        <Button
          variant="ghost"
          data-slot="new-thread"
          keys={newThreadKeys()}
          marker={newThreadButton}
          aria-current={page === "new" ? "page" : undefined}
          xstyle={[
            styles.navRow,
            styles.newThread,
            compact && styles.touchAction,
            page === "new" && styles.navRowActive,
          ]}
          onClick={onNewThread}
        >
          <V2Icon name="plus" size={15} xstyle={styles.navIcon} />
          <span>New</span>
          <span {...stylex.props(styles.navShortcut)}>
            <Keycaps chord={newThreadKeys()} />
          </span>
        </Button>
        <IconButton
          aria-label="Notifications"
          aria-description={
            notifications.unreadNotifCount ? `${notifications.unreadNotifCount} unread` : undefined
          }
          aria-pressed={view === "notifications"}
          active={view === "notifications"}
          xstyle={[styles.bell, compact && styles.touchAction]}
          onClick={() => onViewChange((v) => (v === "notifications" ? "threads" : "notifications"))}
        >
          <V2Icon name="bell" size={16} />
          {notifications.unreadNotifCount > 0 && <span {...stylex.props(styles.unreadDot)} />}
        </IconButton>
      </div>

      {/* Sidebar body: Threads or Notifications */}
      <div {...stylex.props(styles.body)}>
        {view === "threads" && <Drafts source={drafts} page={page} onOpenDraft={onOpenDraft} />}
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
        ) : connecting ? (
          <div {...stylex.props(styles.connecting)}>
            <LoadingText>Connecting to Med…</LoadingText>
          </div>
        ) : (
          <SidebarList
            drafted={drafted}
            activateOnArrows={!compact}
            state={page ? { ...sidebar, selectedId: null } : sidebar}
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
            onArchiveAll={(items) => {
              void Promise.allSettled(items.map((item) => closeThread(item.id, {}, browserFetch)));
            }}
            onDelete={(item) => {
              void deleteThread(item.id, browserFetch).catch(() => {});
            }}
          />
        )}
      </div>

      <SidebarPages compact={compact} page={page} onTogglePage={onTogglePage} />
    </WindowColumn>
  );
}

/** One Tab stop for the whole strip. Arrow keys explore names without
 * leaving the thread. On a phone the six pages also have visible names. */
function SidebarPages({
  compact,
  page,
  onTogglePage,
}: Pick<LeftSidebarProps, "compact" | "page" | "onTogglePage">) {
  const [stop, setStop] = useState(() =>
    Math.max(
      0,
      FOOTER_PAGES.findIndex((row) => row.page === page),
    ),
  );
  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = buttons.findIndex((button) => button === event.target);
    if (index < 0) return;
    let next;
    switch (event.key) {
      case "ArrowLeft":
        next = index - 1;
        break;
      case "ArrowRight":
        next = index + 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = buttons.length - 1;
        break;
      case "ArrowDown":
      case "ArrowUp": {
        const columns = buttons.findIndex((button) => button.offsetTop !== buttons[0]!.offsetTop);
        if (columns < 1) return;
        next = index + (event.key === "ArrowDown" ? columns : -columns);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  }
  return (
    <div
      role="toolbar"
      tabIndex={-1}
      aria-label="Workspace pages"
      onKeyDown={move}
      {...stylex.props(styles.pages, compact && styles.namedPages)}
    >
      {FOOTER_PAGES.map(({ page: destination, icon, label }, index) => (
        <IconButton
          key={destination}
          aria-label={label}
          tabIndex={index === stop ? 0 : -1}
          active={page === destination}
          aria-current={page === destination ? "page" : undefined}
          onFocus={() => setStop(index)}
          xstyle={[styles.page, compact && styles.namedPage]}
          onClick={() => onTogglePage(destination)}
        >
          <V2Icon name={icon} size={16} />
          {compact && <span {...stylex.props(styles.name, text.truncate)}>{label}</span>}
        </IconButton>
      ))}
    </div>
  );
}

function Drafts({
  source,
  page,
  onOpenDraft,
}: {
  source: ThreadDrafts;
  page: PageName | null;
  onOpenDraft: (page: DraftPage) => void;
}) {
  const drafts = useSyncExternalStore(source.subscribe, source.all);
  return drafts.length ? (
    <section aria-label="Drafts" {...stylex.props(styles.drafts)}>
      <div {...stylex.props(styles.draftsLabel)}>Drafts</div>
      {drafts.map((draft) => (
        <Button
          key={draft.page}
          variant="ghost"
          data-slot="thread-draft"
          aria-current={page === draft.page ? "page" : undefined}
          xstyle={[styles.navRow, page === draft.page && styles.navRowActive]}
          onClick={() => onOpenDraft(draft.page)}
        >
          <span {...stylex.props(text.truncate)}>{draftTitle(draft)}</span>
        </Button>
      ))}
    </section>
  ) : null;
}

const styles = stylex.create({
  // Classic Med's sidebar: one padded column, 2px between its parts. The
  // hairline at its right edge is a shadow, so the content is the full width.
  sidebar: {
    boxSizing: "border-box",
    overflowY: "auto",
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
  fullWidth: { width: "100%" },
  topRow: {
    // In a short window the list may scroll. Keep the window controls
    // over the title row, never over a thread or a footer link.
    // At 200% zoom Chrome’s 38px strip is just 19 CSS pixels.
    height: "max(32px, var(--med-top-row))",
    position: "sticky",
    top: 0,
    zIndex: 3,
    backgroundColor: tokens.panel,
    containerType: "inline-size",
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
    // The sidebar already has 8px padding. Match the collapsed button.
    paddingLeft: "max(0px, calc(var(--med-titlebar-left) - 4px))",
    color: tokens.muted,
  },
  onlyRow: { paddingRight: "max(0px, calc(var(--med-titlebar-right) - 4px))" },
  // Back and Forward touch.
  arrows: {
    display: { default: "inline-flex", "@container (max-width: 91px)": "none" },
    flexShrink: 0,
  },
  // A row keeps its colour when it is hovered and takes the button's hover
  // fill. The open one holds a firmer fill, hovered or not.
  navShortcut: {
    display: "flex",
    marginLeft: "auto",
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", newThreadButton)]: 1,
      [stylex.when.ancestor(":focus-visible", newThreadButton)]: 1,
    },
  },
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
  actions: { display: "flex", alignItems: "center", gap: 2, flexShrink: 0 },
  newThread: { flex: "1", minWidth: 0 },
  bell: { position: "relative", width: 36, height: 32, borderRadius: radius.row },
  touchAction: { minWidth: 44, height: 44 },
  unreadDot: {
    position: "absolute",
    top: "calc(50% - 9px)",
    left: "calc(50% + 2px)",
    width: 6,
    height: 6,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
    boxShadow: `0 0 0 1.5px ${tokens.panel}`,
  },
  pages: {
    flexShrink: 0,
    display: "grid",
    gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
    gap: 2,
    paddingTop: 5,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  namedPages: {
    gridTemplateColumns: {
      default: "repeat(6, minmax(0, 1fr))",
      "@media (max-width: 579px)": "repeat(3, minmax(0, 1fr))",
    },
  },
  page: { width: "100%", minWidth: 0, height: 34, borderRadius: radius.row },
  namedPage: { height: 48, flexDirection: "column", gap: 3 },
  name: { maxWidth: "100%", fontSize: 11.5, lineHeight: 1.25, fontWeight: 500 },
  // The scrollbar is at the sidebar's edge; the rows keep the 8px inset.
  body: {
    flex: "1",
    minHeight: 96,
    overflowY: "auto",
    marginInline: -8,
    paddingBlock: 0,
    paddingInline: 8,
  },
  drafts: { display: "flex", flexDirection: "column" },
  draftsLabel: {
    marginTop: 18,
    marginBottom: 4,
    marginInline: 10,
    fontSize: 12.5,
    fontWeight: 500,
    color: tokens.muted,
  },
  // In the place of the list's first section label.
  connecting: {
    marginTop: 18,
    marginInline: 10,
    fontSize: 12.5,
    lineHeight: 1.5,
    color: tokens.muted,
  },
});
