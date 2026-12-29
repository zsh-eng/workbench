import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { SearchIndex, type SearchPassage } from "@workbench/search";
import { annotationsQuery } from "@/hooks/place-queries";
import { projectHighlights } from "../earlier/projection";
import { useEarlierIndex } from "../earlier/store";
import type { Book } from "@/data/books";

export interface AnnotationMatch {
  kind: "Highlight" | "Note";
  highlightId?: string;
  text: string;
}

// Annotations remain searchable when the EPUB itself isn't downloaded.
// Earlier marks have a usable target only after matching this exact edition.
export function useLibraryAnnotations(books: Book[], enabled: boolean) {
  const { data } = useQuery({ ...annotationsQuery, enabled });
  const { editions } = useEarlierIndex();
  return useMemo(() => {
    if (!enabled || !data) return;
    const passages = new Map<string, SearchPassage[]>();
    const entries = new Map<string, AnnotationMatch>();
    function add(bookId: string, entry: AnnotationMatch) {
      if (!entry.text.trim()) return;
      const list = passages.get(bookId) ?? [];
      const id = "annotation-" + entries.size;
      entries.set(id, entry);
      list.push({ id, text: entry.text });
      passages.set(bookId, list);
    }
    const ids = new Map(data.highlights.map((h) => [h.id, h]));
    for (const n of data.notes) {
      if (n.kind !== "note") continue;
      const h = n.highlightId ? ids.get(n.highlightId) : undefined;
      const quote = n.quote?.text ?? h?.selectedText;
      const text =
        quote && (!h || h.color === "invisible") ? [quote, n.content].join("\n\n") : n.content;
      add(n.bookId, { kind: "Note", text, highlightId: h?.id });
    }
    for (const book of books) {
      const edition = editions.get(book.id);
      const native = data.highlights.filter((h) => h.bookId === book.id);
      const { rendered, visible } = projectHighlights(
        edition?.file === book.sourceFileId ? edition : undefined,
        native,
      );
      for (const h of rendered) {
        if (h.color !== "invisible")
          add(book.id, { kind: "Highlight", text: h.selectedText, highlightId: h.id });
      }
      for (const [highlightId, { marks }] of visible) {
        for (const mark of marks)
          if (mark.note) add(book.id, { kind: "Note", text: mark.note, highlightId });
      }
    }
    return {
      entries,
      index: new SearchIndex(Array.from(passages, ([id, passages]) => ({ id, passages }))),
    };
  }, [books, data, editions, enabled]);
}
