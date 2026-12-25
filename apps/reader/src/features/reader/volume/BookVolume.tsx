import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { useFileUrl } from "@/hooks/use-file-url";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { isNightPaper } from "@/lib/reader-papers";
import type { Book } from "@/data/books";
import type { Highlight } from "@/types/highlight";
import { bind, lastFrame, type Edition } from "./bind";

export function bookEdition(book: Book, highlights: readonly Highlight[], cover?: string): Edition {
  let latest: Highlight | undefined;
  for (const h of highlights) {
    if (
      h.bookId === book.id &&
      h.color !== "invisible" &&
      h.selectedText.trim() &&
      (!latest || h.createdAt > latest.createdAt)
    )
      latest = h;
  }
  const chapters = book.toc.map((c) => c.label.trim());
  const chapter =
    chapters.find((c) => /^chapter\b/i.test(c)) ?? chapters.find((c) => c && c !== book.title);
  return { title: book.title, author: book.author, cover, passage: latest?.selectedText, chapter };
}

export function BookVolume({
  book,
  highlights,
  open,
  automatic,
}: {
  book: Book;
  highlights: readonly Highlight[];
  open: boolean;
  automatic: boolean;
}) {
  const { url, error } = useFileUrl(book.cover?.fileId, { localOnly: true });
  const night = isNightPaper(useReaderSettings().settings.theme);
  const [edition] = useState(() => bookEdition(book, highlights));
  const [paint, setPaint] = useState<Awaited<ReturnType<typeof bind>>>();
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const frame = useRef(open && !automatic ? lastFrame : 0);
  const waiting = !!book.cover?.fileId && !url && !error;
  useEffect(() => {
    if (waiting) return;
    let active = true;
    void bind({ ...edition, cover: url }, night)
      .then((draw) => {
        if (active) setPaint(() => draw);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [edition, night, url, waiting]);

  useLayoutEffect(() => {
    const node = canvas.current;
    if (!paint || !node) return;
    const from = frame.current,
      to = open ? lastFrame : 0;
    const duration = reduced ? 0 : (580 * Math.abs(from - to)) / lastFrame;
    const start = performance.now() + (automatic && open ? 420 : 0);
    let id = 0,
      previous = -1;
    const draw = (now: number) => {
      const t = duration ? Math.max(0, Math.min(1, (now - start) / duration)) : 1;
      frame.current = Math.round(from + (to - from) * t);
      if (previous !== frame.current) {
        previous = frame.current;
        paint(node, frame.current);
        node.style.transform = "translateX(" + (-4 * frame.current) / lastFrame + "px)";
      }
      if (t < 1) id = requestAnimationFrame(draw);
    };
    draw(performance.now());
    return () => cancelAnimationFrame(id);
  }, [open, paint, automatic, reduced]);
  if (failed && !paint) return <span className="reading-volume" data-open={open || undefined} />;
  return (
    <canvas
      ref={canvas}
      className="reading-volume"
      data-painted={paint ? "" : undefined}
      width={192}
      height={192}
    />
  );
}
