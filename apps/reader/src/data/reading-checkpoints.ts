/** Per-device resume locations and Library last-read ordering. */
import { sameReaderAnchor } from "@/lib/reader-anchor";
import type { ContentAnchor } from "@/lib/pagination-v2";
import { getOrCreateDeviceId } from "@/lib/device";
import { db, isNotDeleted } from "./database";

export interface ReadingCheckpoint {
  id: string; // Stable primary key: `resume:${deviceId}:${bookId}`
  bookId: string; // Foreign key to Book
  deviceId: string; // Device that owns this checkpoint
  currentSpineIndex: number; // Current chapter/spine index
  scrollProgress: number; // Chapter-local percentage in the range 0-100
  /**
   * Whole-book progress in the range 0-1: the leading page's place among all
   * pages. Only a Reader that has paginated the whole book knows it, so a
   * checkpoint saved before that, or by an older client, does not have it.
   */
  bookProgress?: number;
  /** A stable passage, independent of page count and font. Older devices send only progress. */
  anchor?: ContentAnchor;
  sourceFileId?: string;
  lastRead: number; // Timestamp when this checkpoint was last updated
  /**
   * When the place last moved. The Reader saves its place again whenever a
   * book opens or goes to the background, which moves `lastRead` alone;
   * Activity says a device's place moved only on the day it did. A
   * checkpoint saved before this was added does not have it.
   */
  movedAt?: number;
}

/** Within this many chapter percent, a place has not moved: a relayout
 * can shift a page's percentage a little. */
const SAME_PLACE_PERCENT = 0.5;

function samePlace(
  a: Pick<ReadingCheckpoint, "currentSpineIndex" | "scrollProgress" | "anchor">,
  b: Pick<ReadingCheckpoint, "currentSpineIndex" | "scrollProgress" | "anchor">,
): boolean {
  if (a.anchor && b.anchor) return sameReaderAnchor(a.anchor, b.anchor);
  return (
    a.currentSpineIndex === b.currentSpineIndex &&
    Math.abs(a.scrollProgress - b.scrollProgress) < SAME_PLACE_PERCENT
  );
}

export function createReadingCheckpointId(bookId: string, deviceId: string): string {
  return `resume:${deviceId}:${bookId}`;
}

/**
 * Every writer passes a percentage. Values from 0 to 1 are percentages too:
 * page 2 of a 201-page chapter is 0.5% through it, not half way.
 */
function normalizeCheckpointScrollProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export async function getReadingCheckpointForDevice(
  bookId: string,
  deviceId: string,
): Promise<ReadingCheckpoint | undefined> {
  const checkpoint = await db.readingCheckpoints.get(createReadingCheckpointId(bookId, deviceId));
  return checkpoint && isNotDeleted(checkpoint) ? checkpoint : undefined;
}

export async function getCurrentDeviceReadingCheckpoint(
  bookId: string,
): Promise<ReadingCheckpoint | undefined> {
  return getReadingCheckpointForDevice(bookId, getOrCreateDeviceId());
}

export async function getReadingCheckpointsForBook(bookId: string): Promise<ReadingCheckpoint[]> {
  return (await db.readingCheckpoints.byIndex("bookId", bookId)).filter(isNotDeleted);
}

/**
 * The latest checkpoint per book across all devices: where the book was last
 * read, and when. The Library sorts by its time and shows its position as
 * reading progress. Checkpoints are written while reading (page turns,
 * periodic flushes, and tab hide), so a book read on another device still
 * sorts by its most recent activity.
 */
export async function getLatestReadingCheckpoints(): Promise<Map<string, ReadingCheckpoint>> {
  // One read of the table, not a cursor (see `getAllBooks`).
  const checkpoints = (await db.readingCheckpoints.toArray()).filter(isNotDeleted);

  const latestByBook = new Map<string, ReadingCheckpoint>();
  for (const checkpoint of checkpoints) {
    const existing = latestByBook.get(checkpoint.bookId);
    if (!existing || checkpoint.lastRead > existing.lastRead) {
      latestByBook.set(checkpoint.bookId, checkpoint);
    }
  }
  return latestByBook;
}

export async function upsertReadingCheckpoint(
  checkpoint: Omit<ReadingCheckpoint, "id">,
  expectedDateAdded?: number,
): Promise<string | undefined> {
  const id = createReadingCheckpointId(checkpoint.bookId, checkpoint.deviceId);
  const scrollProgress = normalizeCheckpointScrollProgress(checkpoint.scrollProgress);
  return db.transaction("rw", [db.books, db.readingCheckpoints], async (db) => {
    // Closing the Reader can flush a final position after Remove book.
    const [book, saved] = await Promise.all([
      db.books.get(checkpoint.bookId),
      db.readingCheckpoints.get(id),
    ]);
    if (
      book?.isDeleted ||
      (expectedDateAdded !== undefined && book?.dateAdded !== expectedDateAdded)
    )
      return;
    const stayed =
      saved !== undefined &&
      isNotDeleted(saved) &&
      samePlace(saved, { ...checkpoint, scrollProgress });
    // A place saved before `movedAt` moved at its last save, or before.
    const movedAt =
      checkpoint.movedAt ?? (stayed ? (saved.movedAt ?? saved.lastRead) : checkpoint.lastRead);
    await db.readingCheckpoints.put({
      ...checkpoint,
      id,
      scrollProgress,
      ...(checkpoint.bookProgress !== undefined
        ? { bookProgress: Math.max(0, Math.min(1, checkpoint.bookProgress)) }
        : {}),
      movedAt,
      isDeleted: false,
    });
    return id;
  });
}

export async function upsertCurrentDeviceReadingCheckpoint(
  checkpoint: Omit<ReadingCheckpoint, "id" | "deviceId">,
  expectedDateAdded?: number,
): Promise<string | undefined> {
  return upsertReadingCheckpoint(
    {
      ...checkpoint,
      deviceId: getOrCreateDeviceId(),
    },
    expectedDateAdded,
  );
}
