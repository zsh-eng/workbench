import { reportError, showToast } from "../src/state";
import { views, type Actions, type Outcome } from "../src/typography/ReadingDecisions";
import { send, type Request, type Removal, type Snapshot } from "./messages";

export function useShelf(url: string, { shelf }: Snapshot, update: (data: Snapshot) => void) {
  // The store serializes writes. A menu refresh must never swallow the next click.
  async function change(
    request: Exclude<Request, Removal>,
    message?: string,
    undo?: Extract<Request, { op: "outcome" }>,
  ) {
    try {
      const next = await send(url, request);
      if (!next) throw Error("This article is no longer saved.");
      update(next);
      if (message)
        showToast(
          message,
          undo
            ? { label: "Undo", run: () => void change({ ...undo, restoreRank: next.previousRank }) }
            : undefined,
          {
            brief: !undo,
          },
        );
    } catch (error) {
      reportError(error);
      void send(url, { op: "read" })
        .then((next) => {
          if (next) update(next);
        })
        .catch(reportError);
    }
  }
  const actions: Actions = {
    status: shelf.status,
    kept: shelf.kept,
    toggleFavourite: () =>
      void change(
        { op: "favourite", kept: !shelf.kept },
        shelf.kept ? "Removed from Favourites" : "Added to Favourites",
      ),
    setOutcome: (status: Outcome) =>
      void change(
        { op: "outcome", status, expected: shelf.status },
        status === "saved"
          ? "Returned to Inbox"
          : status === "archived"
            ? "Archived"
            : views[status].title,
        { op: "outcome", status: shelf.status, expected: status },
      ),
  };
  return {
    actions,
    queuePosition: shelf.queuePosition,
    toggleQueue: () =>
      void change(
        { op: "queue", queued: !shelf.queuePosition },
        shelf.queuePosition ? "Removed from queue" : "Added to queue",
      ),
    refreshQueue: () => void change({ op: "local" }),
  };
}
