import {
  queueIds,
  shelfRecords,
  moveQueued,
  outcome,
  setOutcome,
} from "./shelfSync";
import { createPortal } from "react-dom";
import { Tooltip } from "@base-ui/react/tooltip";
import {
  Archive,
  ArchiveRestore,
  ListPlus,
  ListMinus,
  BookX,
  ArrowUpRight,
  BookmarkPlus,
  Link2,
  LogIn,
  RefreshCw,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Toast } from "@workbench/elements/toast";
import "@workbench/elements/toast.css";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactElement,
} from "react";
import type { SyncSummary } from "@zsh-eng/local-sync";
import { signInWithGoogle, signOut } from "./api";
import { edits, editLibrary, removeArticle, type Article } from "./articles";
import {
  articles,
  dismissToast,
  holdToast,
  reportError,
  showToast,
  undoToast,
  useSession,
  useToast,
} from "./state";
import { listMotion } from "./motion";
import type { Session } from "./sync/session";
import type { Fields } from "./sync/storage";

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
export function articleActions(
  article: Article,
  actions: ReturnType<typeof useActions>,
  queued: boolean,
) {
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
            run: () => void actions.archive(article, "dnf"),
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
    },
  };
  return { library, reading, original, copyLink, remove };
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
