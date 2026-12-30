import {
  queueIds,
  shelfRecords,
  moveQueued,
  outcome,
  setOutcome,
} from "./shelfSync";
import { createPortal } from "react-dom";
import { Menu } from "@base-ui/react/menu";
import { Tooltip } from "@base-ui/react/tooltip";
import {
  Archive,
  ArchiveRestore,
  ListPlus,
  ListMinus,
  BookX,
  ArrowUpRight,
  BookmarkPlus,
  ChevronLeft,
  Clock,
  Highlighter,
  History,
  FileText,
  LayoutGrid,
  Link2,
  LogIn,
  MoreHorizontal,
  LogOut,
  RefreshCw,
  Settings,
  Share,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Toast } from "@workbench/elements/toast";
import "@workbench/elements/toast.css";
import {
  cloneElement,
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import type { SyncSummary } from "@zsh-eng/local-sync";
import { signInWithGoogle, signOut } from "./api";
import { edits, editLibrary, removeArticle, type Article } from "./articles";
import {
  articles,
  useDerived,
  dismissToast,
  holdToast,
  reportError,
  showToast,
  undoToast,
  useSession,
  useStatusText,
  useToast,
} from "./state";
import { updateSettings, useSettings } from "./settings";
import { Choice } from "./SettingsPage";
import { Sheet, useCompact, useWide } from "./surface";
import { listMotion } from "./motion";
import type { Session } from "./sync/session";
import type { Fields } from "./sync/storage";

/** A page's bar: back to the library, and the account. */
export function PageBar({
  title,
  back = "/",
}: {
  title?: string;
  back?: string;
}) {
  const navigate = useNavigate();
  return (
    <div className="bar">
      <button type="button" className="back" onClick={() => navigate(back)}>
        <ChevronLeft size={title ? 25 : 20} strokeWidth={title ? 2.4 : 2} />{" "}
        {title ? <span className="visually-hidden">Library</span> : "Library"}
      </button>
      {title && <h1 className="bar-title">{title}</h1>}
      <span className="spacer" />
      <AccountMenu />
    </div>
  );
}

/** Names the browser tab after the page while it is open. */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title} – Arctic` : "Arctic";
    return () => {
      document.title = "Arctic";
    };
  }, [title]);
}

export const ToolPortal = createContext<HTMLElement | undefined>(undefined);

export function Tip({
  label,
  keys,
  side,
  children,
}: {
  label: string;
  keys?: string;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactElement;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal container={useContext(ToolPortal)}>
        <Tooltip.Positioner
          className="popup-layer"
          sideOffset={side === "right" ? 10 : 8}
          side={side}
        >
          <Tooltip.Popup className="tooltip">
            {label}
            {keys && <kbd>{keys}</kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/**
 * Library edits. Each one uploads shortly after; archive and remove can be
 * undone. A card that leaves or returns moves the cards around it.
 */
export function useActions() {
  const session = useSession();
  const run = (work: () => Promise<unknown>) =>
    listMotion(work).then(
      () => {
        session.syncSoon();
        return true;
      },
      (error) => {
        reportError(error);
        return false;
      },
    );
  const library = (article: Article, fields: Fields) => () =>
    editLibrary(session.arctic, article, fields);
  return {
    favourite: (article: Article) =>
      run(library(article, edits.favourite(!article.favourite))),
    toggleQueue: (article: Article) => {
      const previous = queueIds(
        articles(session),
        shelfRecords(session.reading),
      );
      const removing = previous.includes(article.id);
      const order = removing
        ? previous.filter((id) => id !== article.id)
        : [...previous, article.id];
      void moveQueued(session, article.id, order).then(
        () =>
          showToast(removing ? "Removed from queue" : "Added to queue", {
            label: "Undo",
            run: () =>
              void moveQueued(session, article.id, previous).catch(reportError),
            done: "Undone",
          }),
        reportError,
      );
    },
    archive: (article: Article, decision?: "dnf" | "finished") => {
      const prior = shelfRecords(session.reading).get(article.id);
      const archived = !article.archived;
      return run(() =>
        setOutcome(
          session,
          article.id,
          archived ? (decision ?? "archived") : "saved",
        ),
      ).then((done) => {
        if (done)
          showToast(
            (count) =>
              archived
                ? count === 1
                  ? decision === "dnf"
                    ? "Didn’t finish"
                    : decision === "finished"
                      ? "Finished"
                      : "Archived"
                  : `${count} archived`
                : count === 1
                  ? "Moved to Inbox"
                  : `${count} moved to Inbox`,
            {
              label: "Undo",
              run: () =>
                void run(() =>
                  setOutcome(
                    session,
                    article.id,
                    outcome(article, prior),
                    prior,
                  ),
                ),
              done: archived ? "Back in Inbox" : "Back in Archive",
            },
            { key: decision ?? (archived ? "archive" : "unarchive") },
          );
        return done;
      });
    },
    save: (article: Article) =>
      run(library(article, edits.save())).then(
        (done) => done && showToast("Saved"),
      ),
    remove: (article: Article) => {
      let undo: (() => Promise<void>) | undefined;
      return run(async () => {
        undo = await removeArticle(session.arctic, session.copies, article);
      }).then(
        (done) =>
          done &&
          undo &&
          showToast(
            (count) =>
              count === 1
                ? "Removed from your library"
                : `${count} removed from your library`,
            { label: "Undo", run: () => void run(undo!), done: "Restored" },
            { key: "remove" },
          ),
      );
    },
  };
}

export function ArticleMenu({
  article,
  trigger,
  onRemoved,
}: {
  article: Article;
  trigger: ReactElement<{ onClick?: () => void }>;
  onRemoved?: () => void;
}) {
  const compact = useCompact();
  const [open, setOpen] = useState(false);
  if (compact)
    return (
      <>
        {cloneElement(trigger, { onClick: () => setOpen(true) })}
        <ActionSheet
          article={open ? article : null}
          onClose={() => setOpen(false)}
          onRemoved={onRemoved}
          inToolbar
        />
      </>
    );
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={trigger} />
      <ArticleMenuPopup article={article} onRemoved={onRemoved} />
    </Menu.Root>
  );
}

/**
 * A phone's article menu: a sheet that names the article, with rows a thumb
 * can reach. It keeps its article while it closes.
 */
function ActionSheet({
  article,
  onClose,
  onRemoved,
  inToolbar = false,
}: {
  article: Article | null;
  onClose: () => void;
  onRemoved?: () => void;
  /** Favourite and Archive are already in the reader's toolbar. */
  inToolbar?: boolean;
}) {
  const [shown, setShown] = useState(article);
  if (article && article !== shown) setShown(article);
  return (
    <Sheet
      isOpen={article !== null}
      onOpenChange={(open) => !open && onClose()}
      title={shown ? `Actions for ${shown.title}` : "Actions"}
    >
      {shown && (
        <ActionRows
          article={shown}
          onClose={onClose}
          onRemoved={onRemoved}
          inToolbar={inToolbar}
        />
      )}
    </Sheet>
  );
}

type ArticleAction = {
  icon: LucideIcon;
  label: string;
  /** The reader's shortcut, shown in menus. */
  keys?: string;
  run: () => void;
  danger?: boolean;
};

/**
 * What an article's menu and a phone's action sheet offer: its place in the
 * library, the original, and removal.
 */
function useArticleActions(
  article: Article,
  actions: ReturnType<typeof useActions>,
  onRemoved?: () => void,
) {
  const record = useDerived(useSession().reading, shelfRecords).get(article.id);
  const queued = record && "rank" in record;
  const reading: ArticleAction[] =
    article.saved && !article.archived
      ? [
          {
            icon: queued ? ListMinus : ListPlus,
            label: queued ? "Remove from queue" : "Add to queue",
            run: () => actions.toggleQueue(article),
          },
          {
            icon: BookX,
            label: "Didn’t finish",
            run: () =>
              void actions.archive(article, "dnf").then((ok) => {
                if (ok) onRemoved?.();
              }),
          },
        ]
      : [];
  const library: ArticleAction[] = article.saved
    ? [
        {
          icon: Star,
          label: article.favourite ? "Remove from Favourites" : "Favourite",
          keys: "F",
          run: () => void actions.favourite(article),
        },
        {
          icon: article.archived ? ArchiveRestore : Archive,
          label: article.archived ? "Move to Inbox" : "Archive",
          keys: "E",
          run: () => void actions.archive(article),
        },
      ]
    : [
        {
          icon: BookmarkPlus,
          label: "Save to library",
          run: () => void actions.save(article),
        },
      ];
  const original: ArticleAction = {
    icon: ArrowUpRight,
    label: "Open original",
    keys: "O",
    run: () => window.open(article.url, "_blank", "noopener,noreferrer"),
  };
  const copyLink: ArticleAction = {
    icon: Link2,
    label: "Copy link",
    run: () =>
      void navigator.clipboard
        .writeText(article.url)
        .then(() => showToast("Link copied"), reportError),
  };
  const remove: ArticleAction = {
    icon: Trash2,
    label: "Remove from library",
    danger: true,
    run: () => {
      void actions.remove(article);
      onRemoved?.();
    },
  };
  return { library, reading, original, copyLink, remove };
}

function ActionRows({
  article,
  onClose,
  onRemoved,
  inToolbar,
}: {
  article: Article;
  onClose: () => void;
  onRemoved?: () => void;
  inToolbar: boolean;
}) {
  const { library, reading, original, copyLink, remove } = useArticleActions(
    article,
    useActions(),
    onRemoved,
  );
  // A phone shares the link where it can.
  const share: ArticleAction | undefined =
    typeof navigator.share === "function"
      ? {
          icon: Share,
          label: "Share",
          run: () =>
            void navigator
              .share({ title: article.title, url: article.url })
              .catch(() => {}),
        }
      : undefined;
  const row = (action: ArticleAction) => (
    <button
      key={action.label}
      type="button"
      className={action.danger ? "action-row danger" : "action-row"}
      onClick={() => {
        onClose();
        action.run();
      }}
    >
      <action.icon size={20} />
      {action.label}
    </button>
  );
  return (
    <div className="action-sheet">
      <header className="action-head">
        <span className="action-host">{article.host}</span>
        <strong>{article.title}</strong>
      </header>
      <div className="action-group" hidden={inToolbar && article.saved}>
        {library.map(row)}
      </div>
      <div className="action-group">
        {reading.map(row)}
        {row(original)}
        {row(share ?? copyLink)}
      </div>
      <div className="action-group">{row(remove)}</div>
    </div>
  );
}

/**
 * One menu serves every card in the library. A card has a plain button, so a
 * long library mounts no menu machinery per card.
 */
type CardMenuState = { article: Article; anchor: HTMLElement } | null;
let cardMenu: CardMenuState = null;
const cardMenuListeners = new Set<() => void>();
function setCardMenu(next: CardMenuState) {
  cardMenu?.anchor.setAttribute("aria-expanded", "false");
  next?.anchor.setAttribute("aria-expanded", "true");
  cardMenu = next;
  cardMenuListeners.forEach((listener) => listener());
}

export function CardMenu() {
  const opened = useSyncExternalStore(
    (listener) => {
      cardMenuListeners.add(listener);
      return () => cardMenuListeners.delete(listener);
    },
    () => cardMenu,
  );
  // The popup keeps its article while it closes.
  const [shown, setShown] = useState(opened);
  if (opened && opened !== shown) setShown(opened);
  const compact = useCompact();
  if (compact)
    return (
      <ActionSheet
        article={opened?.article ?? null}
        onClose={() => setCardMenu(null)}
      />
    );
  return (
    <Menu.Root
      open={opened !== null}
      modal={false}
      onOpenChange={(open, details) => {
        if (open) return;
        // A press on the open card's button closes the menu with its click.
        if (
          details.reason === "outside-press" &&
          opened?.anchor.contains(details.event.target as Node)
        )
          return details.cancel();
        setCardMenu(null);
      }}
    >
      {shown && (
        <ArticleMenuPopup article={shown.article} anchor={shown.anchor} />
      )}
    </Menu.Root>
  );
}

export function CardMenuButton({ article }: { article: Article }) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={`More for ${article.title}`}
      aria-haspopup="menu"
      aria-expanded="false"
      onClick={(event) => {
        const anchor = event.currentTarget;
        setCardMenu(cardMenu?.anchor === anchor ? null : { article, anchor });
      }}
    >
      <MoreHorizontal size={18} />
    </button>
  );
}

function ArticleMenuPopup({
  article,
  anchor,
  onRemoved,
}: {
  article: Article;
  /** Positions a menu that has no trigger; focus returns here after a key closes it. */
  anchor?: HTMLElement;
  onRemoved?: () => void;
}) {
  const { library, reading, original, copyLink, remove } = useArticleActions(
    article,
    useActions(),
    onRemoved,
  );
  const item = (action: ArticleAction) => (
    <Item
      key={action.label}
      icon={<action.icon size={16} />}
      keys={action.keys}
      danger={action.danger}
      onClick={action.run}
    >
      {action.label}
    </Item>
  );
  return (
    <Menu.Portal>
      <Menu.Positioner
        className="popup-layer"
        sideOffset={6}
        align="end"
        anchor={anchor}
      >
        <Menu.Popup
          className="menu"
          finalFocus={
            anchor && ((type) => (type === "keyboard" ? anchor : true))
          }
        >
          {[...library, ...reading, original, copyLink].map(item)}
          <Menu.Separator className="menu-separator" />
          {item(remove)}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

function Item({
  icon,
  keys,
  danger,
  onClick,
  children,
}: {
  icon: ReactNode;
  keys?: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Menu.Item
      className={danger ? "menu-item danger" : "menu-item"}
      onClick={onClick}
    >
      {icon}
      {children}
      {keys && <kbd>{keys}</kbd>}
    </Menu.Item>
  );
}

/**
 * What the sync row does: sync now, or what the status asks for (sign in
 * again after a session ends, reload after the server requires an update).
 */
export function syncAction(session: Session, status: SyncSummary) {
  if (status.action === "sign-in")
    return {
      label: "Sign in again",
      icon: LogIn,
      run: () => {
        // Back from the redirect, the account reads as unknown, not "Sign in
        // again", until the account check answers.
        session.controller.beginSignIn();
        void signInWithGoogle().catch(reportError);
      },
    };
  if (status.action === "reload")
    return { label: "Reload", icon: RefreshCw, run: () => location.reload() };
  return {
    label: "Sync now",
    icon: RefreshCw,
    run: () => void session.sync(),
  };
}

/** The account and its places. */
export function AccountMenu() {
  const session = useSession();
  const status = useStatusText();
  const navigate = useNavigate();
  const compact = useCompact();
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const { account } = session;
  const face = account.image ? (
    <img src={account.image} alt="" referrerPolicy="no-referrer" />
  ) : (
    (account.name || account.email).slice(0, 1).toUpperCase()
  );
  // A narrower window has History among its shelves; a wide one keeps it here.
  const places: [ReactNode, string, string][] = [
    ...(!wide
      ? []
      : ([[<History key="history" size={16} />, "History", "/history"]] as [
          ReactNode,
          string,
          string,
        ][])),
    [
      <Highlighter key="highlights" size={compact ? 20 : 16} />,
      "Highlights",
      "/highlights",
    ],
    [
      <Clock key="reading" size={compact ? 20 : 16} />,
      "Reading time",
      "/reading",
    ],
    [
      <FileText key="copies" size={compact ? 20 : 16} />,
      "Article text",
      "/copies",
    ],
    [
      <Settings key="settings" size={compact ? 20 : 16} />,
      "Settings",
      "/settings",
    ],
  ];
  const sync = syncAction(session, status);
  if (compact)
    return (
      <>
        <button
          type="button"
          className="avatar"
          aria-label="Account"
          onClick={() => setOpen(true)}
        >
          {face}
        </button>
        <Sheet isOpen={open} onOpenChange={setOpen} title="Account">
          <AccountSheet
            status={status}
            places={places}
            onClose={() => setOpen(false)}
            onGo={(path) => {
              setOpen(false);
              navigate(path);
            }}
          />
        </Sheet>
      </>
    );
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className="avatar"
        aria-label="Account"
        render={<button type="button" />}
      >
        {face}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          className="popup-layer"
          sideOffset={8}
          align="end"
          side="bottom"
        >
          <Menu.Popup className="menu">
            <div className="menu-account" title={status.detail}>
              <strong>{account.name || account.email}</strong>
              {account.email}
              <br />
              {status.label}
            </div>
            <Menu.Separator className="menu-separator" />
            <Item icon={<sync.icon size={16} />} onClick={sync.run}>
              {sync.label}
            </Item>
            {places.map(([icon, label, path]) => (
              <Item key={path} icon={icon} onClick={() => navigate(path)}>
                {label}
              </Item>
            ))}
            <Menu.Separator className="menu-separator" />
            <Item
              icon={<LogOut size={16} />}
              onClick={() => void leave(session)}
            >
              Sign out
            </Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function AccountSheet({
  status,
  places,
  onClose,
  onGo,
}: {
  status: SyncSummary;
  places: [ReactNode, string, string][];
  onClose: () => void;
  onGo: (path: string) => void;
}) {
  const session = useSession();
  const { account } = session;
  const { layout } = useSettings();
  const sync = syncAction(session, status);
  return (
    <div className="action-sheet">
      <header className="action-head">
        <strong>{account.name || account.email}</strong>
        <span className="action-host">{account.email}</span>
      </header>
      <div className="action-group">
        <button
          type="button"
          className="action-row"
          title={status.detail}
          onClick={sync.run}
        >
          <sync.icon size={20} />
          {sync.label}
          <span className="action-detail">{status.label}</span>
        </button>
        <div className="action-row static">
          <LayoutGrid size={20} />
          Library
          <Choice
            label="Library layout"
            className="segmented action-choice"
            value={layout}
            options={[
              ["cards", "Cards"],
              ["list", "List"],
            ]}
            onChange={(next) => updateSettings({ layout: next })}
          />
        </div>
      </div>
      <div className="action-group">
        {places.map(([icon, label, path]) => (
          <button
            key={path}
            type="button"
            className="action-row"
            onClick={() => onGo(path)}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>
      <div className="action-group">
        <button
          type="button"
          className="action-row"
          onClick={() => {
            onClose();
            void leave(session);
          }}
        >
          <LogOut size={20} />
          Sign out
        </button>
      </div>
    </div>
  );
}

/** Signing out removes this browser's copy. Unsent edits upload first when possible. */
export async function leave(session: Session) {
  if (session.pendingCount) await session.sync();
  if (
    session.pendingCount &&
    !confirm(
      `${session.pendingCount} changes have not uploaded. Sign out and discard them?`,
    )
  )
    return;
  try {
    await signOut();
  } catch (error) {
    // An ended session has nothing to end on the server.
    if (session.controller.getSnapshot().auth.status !== "expired") {
      reportError(error);
      return;
    }
  }
  window.dispatchEvent(new Event("arctic:sign-out"));
  await session.forget();
  location.assign("/");
}

/**
 * Toasts: Workbench's toast (@workbench/elements/toast), as in Reader, with
 * Undo counting down after Telegram's undo bar. A phone shows it above the
 * bottom bar. It stays usable over a sheet, which makes the rest of the page
 * inert, and the region announces each new toast. ⌘Z or Ctrl+Z undoes while
 * Undo is on offer. A toast keeps its element while it changes: a second
 * archive joins the first ("2 archived"), and Undo turns the same toast into
 * "Back in Inbox" with a check before it leaves.
 */
export function Toaster({ portal }: { portal?: HTMLElement } = {}) {
  const current = useToast();
  // The last toast stays while it leaves.
  const [shown, setShown] = useState(current);
  if (current && current !== shown) setShown(current);
  const leaving = !current && shown !== null;
  const undo = current?.action;
  useEffect(() => {
    if (!undo || !current || current.done) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey))
        return;
      if (event.shiftKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, [contenteditable]")) return;
      event.preventDefault();
      undoToast(current.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, undo]);
  // In the body, so a toast stays live over a sheet, which makes the app
  // inert while it is open.
  return createPortal(
    <div className="toaster" role="status" aria-label="Notifications">
      {shown && (
        <Toast
          key={shown.id}
          className="toast"
          data-leaving={leaving || undefined}
          inert={leaving}
          message={shown.message}
          done={shown.done}
          undo={
            shown.action && {
              label: shown.action.label,
              round: shown.round,
              onUndo: () => undoToast(shown.id),
              onDone: () => dismissToast(shown.id),
            }
          }
          onPointerEnter={() => holdToast(true)}
          onPointerLeave={() => holdToast(false)}
          onFocus={() => holdToast(true)}
          onBlur={() => holdToast(false)}
          onAnimationEnd={(event) => {
            if (event.animationName === "toast-out") setShown(null);
          }}
        />
      )}
    </div>,
    portal ?? document.body,
  );
}
