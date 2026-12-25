import { type ReactNode, useEffect, useEffectEvent, useId, useState } from "react";
import { ArrowRight, Check, X } from "lucide-react";
import type { ReaderStatusAction } from "./hooks/use-reader-status-prompt";
import type { Book } from "@/data/books";
import type { Highlight } from "@/types/highlight";
import { BookVolume } from "./volume/BookVolume";
import "./reading-prompt.css";

export function ReadingPrompt({
  prompt,
  rating,
  onLibrary,
  title,
  book,
  highlights,
  children,
  autoDismiss = true,
}: {
  autoDismiss?: boolean;
  /** Optional decision controls. The book and saved feedback stay in place. */
  children?: ReactNode;
  prompt: ReaderStatusAction;
  rating: ReactNode;
  onLibrary: () => void;
  title: string;
  book?: Book;
  highlights?: readonly Highlight[];
}) {
  const errorId = useId();
  const finished = prompt.targetStatus === "finished";
  const saved = prompt.confirmed;
  // Fast local writes should go straight from the action to the receipt.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!prompt.isPending) return;
    const timer = window.setTimeout(() => setSlow(true), 240);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [prompt.isPending]);
  const automatic = Boolean(prompt.onUndo);
  const open = !prompt.undone && finished !== Boolean(saved);
  const dismiss = useEffectEvent(prompt.onExpire ?? prompt.onDismiss);
  const holdRating = useEffectEvent((held: boolean) => prompt.onRatingHold?.(held));
  // Moving between stars can blur the previous button during a press.
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  const interacting = !prompt.undone && (pressed || focused);
  useEffect(() => {
    if (!autoDismiss || interacting || (saved && !automatic) || prompt.isPending || prompt.error)
      return;
    const duration = prompt.undone ? 1250 : automatic ? 8000 : 10000;
    let timer: number | undefined;
    const resume = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => dismiss(), duration);
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.clearTimeout(timer);
    };
  }, [autoDismiss, interacting, saved, prompt.isPending, prompt.error, prompt.undone, automatic]);
  useEffect(() => {
    if (!interacting || !saved || !finished) return;
    holdRating(true);
    return () => holdRating(false);
  }, [interacting, saved, finished]);
  useEffect(() => {
    if (!pressed) return;
    const end = () => setPressed(false);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    return () => {
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
    };
  }, [pressed]);
  const label = finished ? "Mark as finished" : "Mark as reading";
  const decision = children ?? (
    <>
      <button
        type="button"
        className="reading-copy reading-action text-left"
        aria-label={label}
        onClick={prompt.onConfirm}
        aria-describedby={prompt.error ? errorId : undefined}
        aria-busy={prompt.isPending}
        disabled={prompt.isPending}
      >
        <span className="reading-book-title" title={title}>
          {title}
        </span>
        <span className="reading-label">
          {prompt.isPending && slow ? "Saving…" : label}
          <ArrowRight size={14} aria-hidden />
        </span>
      </button>
      <button
        type="button"
        className="reading-dismiss"
        onClick={prompt.onDismiss}
        aria-label="Dismiss reading status prompt"
      >
        <X size={15} strokeWidth={2.15} aria-hidden />
      </button>
    </>
  );
  return (
    <div
      data-reader-status-prompt=""
      data-testid="chrome-accessory"
      className="reading-prompt"
      data-saved={saved || undefined}
      data-automatic={automatic || undefined}
      onPointerDownCapture={() => setPressed(true)}
      onFocus={(event) => setFocused(event.target.matches(":focus-visible"))}
      onBlur={() => setFocused(false)}
    >
      <span className="reading-prompt-paper" aria-hidden="true" />
      <span className="reading-prompt-art" aria-hidden="true">
        {/* Book closed → open on starting, open → closed on finishing. */}
        {book ? (
          <BookVolume book={book} highlights={highlights ?? []} open={open} automatic={automatic} />
        ) : (
          <span className="reading-volume" data-open={open || undefined} />
        )}
      </span>
      {saved && finished ? (
        <>
          <div className="reading-review">
            <div className="reading-receipt" role="status">
              Finished <Check size={16} aria-hidden />
            </div>
            {rating}
          </div>
          <button
            type="button"
            aria-label="Back to library"
            className="reading-library"
            onClick={onLibrary}
          >
            <span>Library</span>
            <ArrowRight size={18} aria-hidden />
          </button>
        </>
      ) : saved ? (
        <>
          <div className="reading-copy">
            <span className="reading-book-title" title={title}>
              {title}
            </span>
            <span className="reading-receipt" role="status">
              {prompt.undone
                ? prompt.previousStatus
                  ? "Want to read"
                  : "Status cleared"
                : "Reading"}{" "}
              <Check size={15} aria-hidden />
            </span>
          </div>
          {automatic && !prompt.undone && (
            <button
              type="button"
              className="reading-undo"
              disabled={prompt.isPending}
              onClick={prompt.onUndo}
            >
              Undo
            </button>
          )}
        </>
      ) : (
        decision
      )}
      {prompt.error && (
        <p id={errorId} role="alert">
          {prompt.error}
          {automatic && (
            <button className="min-h-11 px-3 font-semibold" onClick={prompt.onDismiss}>
              Dismiss
            </button>
          )}
        </p>
      )}
    </div>
  );
}
