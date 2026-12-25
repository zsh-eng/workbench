import { useReadingStatus } from "@/hooks/use-reading-status";
import { startReadingIfEligible, undoReadingStart, type ReadingStatus } from "@/data/reading-state";
import { useReadingEngagement, type ReadingSurface } from "./use-reading-engagement";
import { createElement, useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { useNavigate } from "react-router-dom";
import {
  ReadingStatusChangeMessage,
  READING_STATUS_TOAST_ID,
} from "@/components/ReadingStatusChangeMessage";

export { READING_STATUS_TOAST_ID };

interface ReaderStatusPrompt {
  previousStatus: ReadingStatus | null;
  targetStatus: "reading" | "finished";
  title: string;
  actionLabel: string;
}

export function getReaderStatusPrompt(
  status: ReadingStatus | null,
  isLastPage = false,
): ReaderStatusPrompt | null {
  if (isLastPage && status !== "finished") {
    return {
      previousStatus: status,
      targetStatus: "finished",
      title: "Finished this book?",
      actionLabel: "Mark as finished",
    };
  }

  if (status === "dnf") {
    return {
      previousStatus: status,
      targetStatus: "reading",
      title: "Giving this book another try?",
      actionLabel: "Start again",
    };
  }

  if (status === null || status === "want-to-read") {
    return {
      previousStatus: status,
      targetStatus: "reading",
      title: "Ready to start reading?",
      actionLabel: "Start reading",
    };
  }

  return null;
}

interface UseReaderStatusPromptOptions {
  bookId: string | undefined;
  isReady: boolean;
  isLastPage?: boolean;
  inlineReceipt?: boolean;
  surface?: ReadingSurface;
}

export interface ReaderStatusAction extends ReaderStatusPrompt {
  confirmed?: boolean;
  onExpire?: () => void;
  onUndo?: () => void;
  undone?: boolean;
  onRatingHold?: (held: boolean) => void;
  isPending: boolean;
  error: string;
  onConfirm: () => void;
  onDismiss: () => void;
}

/** Keeps reading-status feedback with the opened Reader, including save errors. */
export function useReaderStatusPrompt({
  bookId,
  isReady,
  isLastPage = false,
  inlineReceipt = false,
  surface,
}: UseReaderStatusPromptOptions): ReaderStatusAction | undefined {
  const navigate = useNavigate();
  const { status, isLoading, setStatusAsync, refresh } = useReadingStatus(bookId);
  const [dismissedPrompts, setDismissedPrompts] = useState<Set<string>>(() => new Set());
  const [operation, setOperation] = useState({
    key: "",
    pending: false,
    error: "",
  });
  // Keep the same surface while the status query refreshes. Only a
  // successful local write can turn the action into a receipt.
  const [receipt, setReceipt] = useState<{
    bookId: string;
    prompt: ReaderStatusPrompt;
    confirmed: boolean;
    held?: boolean;
    automaticId?: string;
    undone?: boolean;
  }>();
  // An explicit dismissal, a manual choice or Undo ends automation for this visit.
  // Letting the initial prompt time out leaves it available.
  const stopped = useRef<string | undefined>(undefined);
  useEffect(() => {
    stopped.current = undefined;
  }, [bookId]);
  if (receipt && receipt.bookId !== bookId) setReceipt(undefined);
  const eligible =
    isReady &&
    !isLoading &&
    !isLastPage &&
    !operation.pending &&
    receipt?.bookId !== bookId &&
    (status === null || status === "want-to-read");
  useReadingEngagement(eligible ? bookId : undefined, surface, () => {
    if (!bookId || stopped.current === bookId) return;
    stopped.current = bookId;
    void startReadingIfEligible(bookId)
      .then(async (event) => {
        await refresh();
        if (event && stopped.current === bookId) {
          setReceipt({
            bookId,
            prompt: getReaderStatusPrompt(event.previous)!,
            confirmed: true,
            automaticId: event.id,
          });
          setDismissedPrompts((old) => new Set(old).add(bookId + ":reading"));
        }
      })
      .catch(() => toast.error("Couldn’t mark this book as reading."));
  });

  useEffect(() => {
    if (!receipt?.confirmed || receipt.held || receipt.automaticId) return;
    const duration = receipt.prompt.targetStatus === "finished" ? 8000 : 1250;
    const timer = window.setTimeout(() => setReceipt(undefined), duration);
    return () => window.clearTimeout(timer);
  }, [receipt]);
  // Reflow can move the last line to a new page. Keep an accepted
  // finish action available for rating across mobile viewport changes.
  const outdated =
    receipt?.automaticId && !receipt.undone && !operation.pending && status !== "reading";
  if (outdated) setReceipt(undefined);
  const active =
    !outdated &&
    (inlineReceipt || receipt?.automaticId) &&
    receipt?.bookId === bookId &&
    (receipt?.automaticId || receipt?.prompt.targetStatus === "finished" || !isLastPage)
      ? receipt
      : undefined;
  const prompt = active?.prompt ?? getReaderStatusPrompt(status, isLastPage);
  if (!bookId || !prompt || (!active && (!isReady || isLoading))) return;
  // Starting and finishing are separate decisions within this Reader visit.
  const key = `${bookId}:${prompt.targetStatus}`;
  if (dismissedPrompts.has(key) && !active) return;
  const dismiss = () => setDismissedPrompts((previous) => new Set(previous).add(key));

  const isPending = operation.key === key && operation.pending;
  return {
    ...prompt,
    confirmed: active?.confirmed,
    onRatingHold: (held) =>
      setReceipt((current) =>
        current?.confirmed && current.prompt === prompt ? { ...current, held } : current,
      ),
    isPending,
    error: operation.key === key ? operation.error : "",
    onExpire: () => {
      setReceipt(undefined);
      dismiss();
    },
    undone: active?.undone,
    onUndo: active?.automaticId
      ? () => {
          if (operation.pending || active.undone) return;
          setOperation({ key, pending: true, error: "" });
          void undoReadingStart(bookId, active.automaticId!)
            .then((removed) => {
              setReceipt((current) =>
                current !== active ? current : removed ? { ...active, undone: true } : undefined,
              );
              setOperation({ key, pending: false, error: "" });
              return refresh();
            })
            .catch(() => setOperation({ key, pending: false, error: "Couldn’t undo. Try again." }));
        }
      : undefined,
    onDismiss: () => {
      stopped.current = bookId;
      setReceipt(undefined);
      dismiss();
    },
    onConfirm: () => {
      if (operation.pending || active) return;
      stopped.current = bookId;
      if (inlineReceipt) setReceipt({ bookId, prompt, confirmed: false });
      setOperation({ key, pending: true, error: "" });
      void setStatusAsync(prompt.targetStatus)
        .then(() => {
          if (inlineReceipt) {
            setReceipt((current) =>
              current?.prompt === prompt ? { ...current, confirmed: true } : current,
            );
          } else
            toast.success(
              createElement(ReadingStatusChangeMessage, {
                bookId,
                previousStatus: status,
                status: prompt.targetStatus,
              }),
              // One toast for the book's status: a second change updates it.
              prompt.targetStatus === "finished"
                ? {
                    id: READING_STATUS_TOAST_ID,
                    duration: 8000,
                    action: {
                      label: "Back to library",
                      onClick: () => navigate("/"),
                    },
                  }
                : { id: READING_STATUS_TOAST_ID },
            );
          dismiss();
          setOperation({ key, pending: false, error: "" });
        })
        .catch(() => {
          if (inlineReceipt) setReceipt(undefined);
          setOperation({
            key,
            pending: false,
            error: "Couldn’t update reading status. Try again.",
          });
        });
    },
  };
}
