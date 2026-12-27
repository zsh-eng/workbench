import { READING_STATUS_LABELS } from "./BookStatusSheet";
import { RatingStars } from "./BookRating";
import type { ReadingStatus } from "@/types/reading-state";

export const READING_STATUS_TOAST_ID = "reading-status";

/** Status feedback omits book titles so long titles cannot crowd the toast. */
export function ReadingStatusChangeMessage({
  previousStatus,
  status,
  bookId,
}: {
  previousStatus: ReadingStatus | null;
  status: ReadingStatus;
  bookId?: string;
}) {
  if (status === "finished") {
    return (
      <>
        <strong>Finished</strong>
        {bookId && <RatingStars bookId={bookId} layout="prompt" />}
      </>
    );
  }
  return (
    <>
      Changed {previousStatus ? <strong>{READING_STATUS_LABELS[previousStatus]}</strong> : "status"}{" "}
      to <strong>{READING_STATUS_LABELS[status]}</strong>.
    </>
  );
}
