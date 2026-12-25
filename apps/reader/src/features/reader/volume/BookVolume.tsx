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
  const [edition] = useState(() => bookEdition(book, highlights));
  const waiting = !!book.cover?.fileId && !url && !error;
  const binding = useBinding(waiting ? null : { ...edition, cover: url });
  return (
    <VolumeCanvas
      binding={binding}
      open={open}
      initiallyOpen={open && !automatic}
      delay={automatic && open ? 420 : 0}
      className="reading-volume"
      fallback={<span className="reading-volume" data-open={open || undefined} />}
    />
  );
}

export function useBinding(edition: Edition | null) {
  const night = isNightPaper(useReaderSettings().settings.theme);
  const { title, author, cover, passage, chapter } = edition ?? {};
  const [paint, setPaint] = useState<Awaited<ReturnType<typeof bind>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (title === undefined || author === undefined) return;
    let active = true;
    void bind({ title, author, cover, passage, chapter }, night)
      .then((draw) => {
        if (active) setPaint(() => draw);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [title, author, cover, passage, chapter, night]);

  return { paint, failed };
}

export type Binding = ReturnType<typeof useBinding>;

/** Play the same bound book in either direction, starting from its current pose. */
export function VolumeCanvas({
  binding: { paint, failed },
  open,
  initiallyOpen,
  delay,
  className,
  fallback,
  size = 192,
  duration = 580,
  openOffset = -4,
}: {
  binding: Binding;
  open: boolean;
  initiallyOpen: boolean;
  delay: number;
  className: string;
  fallback: React.ReactNode;
  size?: number;
  duration?: number;
  openOffset?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const frame = useRef(initiallyOpen ? lastFrame : 0);
  useLayoutEffect(() => {
    const node = canvas.current;
    if (!paint || !node) return;
    const from = frame.current,
      to = open ? lastFrame : 0;
    const travel = reduced ? 0 : (duration * Math.abs(from - to)) / lastFrame;
    const start = performance.now() + delay;
    let id = 0,
      previous = -1;
    const draw = (now: number) => {
      const t = travel ? Math.max(0, Math.min(1, (now - start) / travel)) : 1;
      frame.current = Math.round(from + (to - from) * t);
      if (previous !== frame.current) {
        previous = frame.current;
        paint(node, frame.current);
        if (openOffset)
          node.style.transform = "translateX(" + (openOffset * frame.current) / lastFrame + "px)";
      }
      if (t < 1) id = requestAnimationFrame(draw);
    };
    draw(performance.now());
    return () => cancelAnimationFrame(id);
  }, [open, paint, delay, duration, openOffset, reduced]);
  if (failed && !paint) return fallback;
  return (
    <canvas
      ref={canvas}
      className={className}
      data-painted={paint ? "" : undefined}
      width={size}
      height={size}
    />
  );
}
