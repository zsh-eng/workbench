import { useBookHighlightsQuery } from "@/hooks/use-highlights-query";
import { useBookNotesQuery } from "@/hooks/use-notes-query";
import { readingSessionKeys } from "@/hooks/use-reading-sessions-query";
import { getBookReadingSessions } from "@/lib/db";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  buildReadingHistory,
  type HistoryMark,
  type ReadingHistory,
} from "./reading-history";

/**
 * The open book's reading history, for Reader tools. It reads the book's
 * sessions when `enabled` turns on, so the tools show the visit under way,
 * and stays off the path that opens the book. Null until the sessions are
 * read.
 */
export function useBookReadingHistory({
  bookId,
  addedAt,
  chapterTitles,
  chapterStartPages,
  pages,
  enabled,
}: {
  bookId: string;
  addedAt: number;
  chapterTitles: readonly string[];
  chapterStartPages: readonly (number | null)[];
  pages: { current: number; total: number } | null;
  enabled: boolean;
}): ReadingHistory | null {
  const sessions = useQuery({
    queryKey: readingSessionKeys.bookHistory(bookId),
    queryFn: async () => ({
      sessions: await getBookReadingSessions(bookId),
      readAt: Date.now(),
    }),
    networkMode: "always",
    // Read again each time the tools open: the visit under way has grown.
    staleTime: 0,
    enabled,
  });
  const { data: highlights } = useBookHighlightsQuery(bookId);
  const { data: notes } = useBookNotesQuery(bookId);

  const marks = useMemo<HistoryMark[]>(() => {
    const result: HistoryMark[] = [];
    for (const highlight of highlights ?? []) {
      if (highlight.color === "invisible") continue;
      result.push({
        id: highlight.id,
        at: highlight.createdAt,
        kind: "highlight",
        color: highlight.color,
      });
    }
    for (const note of notes ?? []) {
      if (note.kind !== "note") continue;
      const color = note.quote?.color;
      result.push({
        id: note.id,
        at: note.createdAt,
        kind: "note",
        color: color && color !== "invisible" ? color : "yellow",
      });
    }
    return result.sort((a, b) => a.at - b.at);
  }, [highlights, notes]);

  const data = sessions.data;
  return useMemo(
    () =>
      data
        ? buildReadingHistory({
            now: data.readAt,
            addedAt,
            sessions: data.sessions,
            marks,
            chapterTitles,
            chapterStartPages,
            pages,
          })
        : null,
    [data, addedAt, marks, chapterTitles, chapterStartPages, pages],
  );
}
