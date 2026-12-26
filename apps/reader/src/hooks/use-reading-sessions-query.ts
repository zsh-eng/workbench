import { db, getBookReadingSessions, type Book, type ReadingSession } from "@/lib/db";
import { getRecordedReadingTimeSummary, type BookFinish } from "@/lib/reading-session-stats";
import { useQuery } from "@tanstack/react-query";

export const readingSessionKeys = {
  overview: ["readingSessions", "overview"] as const,
  bookTime: (bookId: string) => ["readingSessions", "bookTime", bookId] as const,
  bookHistory: (bookId: string) => ["readingSessions", "bookHistory", bookId] as const,
};

function isActiveRecord(record: { isDeleted: boolean }): boolean {
  return !record.isDeleted;
}

export interface ReadingSessionsData {
  books: Book[];
  sessions: ReadingSession[];
  finishes: BookFinish[];
}

/** Loads the local-first source records used by the product Sessions page. */
export function useReadingSessionsQuery(enabled = true) {
  return useQuery({
    enabled,
    queryKey: readingSessionKeys.overview,
    queryFn: async (): Promise<ReadingSessionsData> => {
      const [books, sessions, finishes] = await Promise.all([
        db.books.toArray(),
        db.readingSessions.toArray(),
        db.readingState.toArray(),
      ]);
      return {
        books: books.filter(isActiveRecord),
        sessions: sessions.filter(isActiveRecord),
        finishes: finishes.filter((state) => isActiveRecord(state) && state.status === "finished"),
      };
    },
  });
}

/** Keeps the peek's local read scoped to the open book and off the content-loading path. */
export function useBookReadingTimeQuery(bookId: string, enabled: boolean) {
  return useQuery({
    queryKey: readingSessionKeys.bookTime(bookId),
    queryFn: async () => getRecordedReadingTimeSummary(await getBookReadingSessions(bookId)),
    networkMode: "always",
    enabled,
  });
}
