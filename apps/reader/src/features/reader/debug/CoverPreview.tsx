import { Check, ChevronDown, ChevronLeft, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { useBooks } from "@/hooks/use-book-loader";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { isNightPaper } from "@/lib/reader-papers";
import { useFileUrl } from "@/hooks/use-file-url";
import { useBookHighlightsQuery } from "@/hooks/use-highlights-query";
import type { Book } from "@/data/books";
import { SAMPLE_LIBRARY } from "@/features/design/sample-library";
import { SAMPLE_TEXTS } from "@/features/design/screens/frame/books";
import { bookEdition } from "../volume/BookVolume";
import { bind, lastFrame, type Edition } from "../volume/bind";

const sample = SAMPLE_LIBRARY.find(({ book }) => book.id === "elements-pride")!;
const opening = SAMPLE_TEXTS.find((item) => item.id === "pride")!.chapters[0]!.paragraphs[0];

export default function CoverPreview({ back }: { back: () => void }) {
  const { data: books = [] } = useBooks();
  const [id, select] = useState("");
  const selected = books.find((b) => b.id === id);
  const noCover = id === "no-cover";
  const [replay, reset] = useState(0);
  return (
    <main className="mx-auto flex h-dvh max-w-lg flex-col overflow-y-auto bg-background px-3 pb-[max(14px,env(safe-area-inset-bottom))] pt-[max(10px,env(safe-area-inset-top))] text-foreground">
      <header className="flex items-center justify-between">
        <button
          aria-label="Back to reading prompts"
          onClick={back}
          className="grid size-11 place-items-center"
        >
          <ChevronLeft size={22} />
        </button>
        <h1 className="font-semibold">Cover &amp; Undo</h1>
        <button
          aria-label="Replay preview"
          onClick={() => reset((n) => n + 1)}
          className="grid size-11 place-items-center"
        >
          <RotateCcw size={18} />
        </button>
      </header>
      <label className="relative mx-auto mt-3 flex max-w-full focus-within:ring-2 items-center gap-2 rounded-full bg-secondary px-4 py-3 text-sm font-medium">
        <span className="truncate">
          {noCover ? "Reader · No cover" : (selected?.title ?? sample.book.title)}
        </span>
        <ChevronDown className="shrink-0" size={15} />
        <select
          aria-label="Preview book"
          className="absolute inset-0 size-full opacity-0"
          value={noCover ? id : (selected?.id ?? "")}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">Sample · {sample.book.title}</option>
          <option value="no-cover">Reader · No cover</option>
          {books.length > 0 && (
            <optgroup label="Your library">
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <EditionPreview
        key={JSON.stringify([id, selected?.cover?.fileId, replay])}
        noCover={noCover}
        book={selected}
      />
    </main>
  );
}

function EditionPreview({ book, noCover }: { book?: Book; noCover: boolean }) {
  const { url, error } = useFileUrl(book?.cover?.fileId, { localOnly: true });
  const highlights = useBookHighlightsQuery(book?.id);
  if (book && (highlights.isLoading || (book.cover?.fileId && !url && !error)))
    return (
      <p role="status" className="m-auto text-sm text-muted-foreground">
        Binding…
      </p>
    );
  const edition: Edition = book
    ? bookEdition(book, highlights.data ?? [], url)
    : {
        title: sample.book.title,
        author: sample.book.author,
        cover: noCover ? undefined : sample.coverUrl,
        passage: opening,
      };
  return <Proof edition={edition} />;
}

// This is a replay of a library transition, never a status mutation.
function Proof({ edition }: { edition: Edition }) {
  const night = isNightPaper(useReaderSettings().settings.theme);
  const large = useRef<HTMLCanvasElement>(null);
  const small = useRef<HTMLCanvasElement>(null);
  const [paint, setPaint] = useState<Awaited<ReturnType<typeof bind>>>();
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState<"manual" | "opened" | "automatic" | "reading" | "undone">(
    "manual",
  );
  const automatic = state !== "manual" && state !== "opened";
  const action = {
    manual: ["Mark as reading", "opened"],
    opened: ["Undo", "manual"],
    automatic: ["Undo", "undone"],
    reading: ["Undo", "undone"],
    undone: ["Replay", "automatic"],
  } as const;
  const [label, next] = action[state];
  const [slow, setSlow] = useState(false);
  const reduced = useReducedMotion();
  const frame = useRef(0);
  const open = state === "reading" || state === "opened";
  const { cover, title, author, chapter, passage } = edition;
  useEffect(() => {
    let active = true;
    bind({ cover, title, author, chapter, passage }, night).then(
      (draw) => {
        if (active) setPaint(() => draw);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [cover, title, author, chapter, passage, night]);
  useEffect(() => {
    if (state !== "automatic") return;
    const timer = window.setTimeout(() => setState("reading"), 650);
    return () => window.clearTimeout(timer);
  }, [state]);
  useEffect(() => {
    const hero = large.current,
      icon = small.current;
    if (!paint || !hero || !icon) return;
    const from = frame.current,
      to = open ? lastFrame : 0;
    const duration = ((slow ? 1550 : 580) * Math.abs(from - to)) / lastFrame;
    let id = 0;
    const start = performance.now();
    const ctx = icon.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    let previous = -1;
    const draw = (now: number) => {
      const t = !duration || reduced ? 1 : Math.min(1, Math.max(0, (now - start) / duration));
      frame.current = Math.round(from + (to - from) * t);
      if (previous !== frame.current) {
        previous = frame.current;
        paint(hero, frame.current);
        ctx.clearRect(0, 0, icon.width, icon.height);
        ctx.drawImage(hero, 0, 0, icon.width, icon.height);
      }
      if (t < 1) id = requestAnimationFrame(draw);
    };
    draw(start);
    return () => cancelAnimationFrame(id);
  }, [paint, open, reduced, slow]);
  if (failed)
    return (
      <p role="alert" className="m-auto text-sm">
        Couldn’t load the book preview.
      </p>
    );
  return (
    <>
      <div className="flex min-h-52 flex-1 flex-col items-center justify-center">
        <canvas
          aria-label={title + " by " + author}
          role="img"
          ref={large}
          width={720}
          height={720}
          className="w-[min(90%,43dvh,360px)] drop-shadow-xl"
        />
        {!paint && (
          <span className="absolute text-sm" role="status">
            Binding…
          </span>
        )}
        <p className="mt-3 text-xs font-medium text-muted-foreground">
          {passage ? "Title page & passage" : chapter ? "Title page & chapter" : "Title page"}
        </p>
      </div>
      <div className="mb-6 flex flex-col items-center gap-2">
        <div className="flex items-center gap-1 rounded-full bg-secondary p-1 text-sm font-medium">
          <button
            disabled={!paint}
            onClick={() => {
              setState("manual");
            }}
            aria-pressed={!automatic}
            className="h-10 rounded-full px-4 aria-pressed:bg-background aria-pressed:shadow-sm"
          >
            Status
          </button>
          <button
            disabled={!paint}
            onClick={() => {
              setState("automatic");
            }}
            aria-pressed={automatic}
            className="h-10 rounded-full px-4 aria-pressed:bg-background aria-pressed:shadow-sm"
          >
            Simulate reading
          </button>
        </div>
        {!reduced && (
          <label className="flex min-h-10 items-center gap-2 text-[13px] text-muted-foreground">
            <input
              type="checkbox"
              className="accent-foreground"
              checked={slow}
              onChange={(e) => setSlow(e.target.checked)}
            />
            Slow motion
          </label>
        )}
        <p className="text-center text-xs text-muted-foreground">
          Preview only. Your library stays unchanged.
        </p>
      </div>
      <div className="reading-prompt">
        <span className="reading-prompt-paper" aria-hidden />
        <span className="reading-prompt-art" aria-hidden>
          <canvas className="reading-volume" ref={small} width={192} height={192} />
        </span>
        <div role="status" className="min-w-0 pr-1">
          {state === "manual" ? (
            <>
              <div className="text-xs text-muted-foreground">Library status</div>
              <div className="text-sm font-semibold">Want to read</div>
            </>
          ) : (
            <>
              <div className="reading-receipt max-[360px]:text-[14px]!">
                {state === "undone" ? "Want to read" : "Marked as reading"}
                <Check size={15} aria-hidden />
              </div>
              <div className="truncate text-[13px] text-muted-foreground">{title}</div>
            </>
          )}
        </div>
        <button
          disabled={!paint}
          onClick={() => setState(next)}
          className="min-h-11 text-[13px] font-semibold active:opacity-60"
        >
          <span className="rounded-full bg-foreground/[0.07] px-3 py-2">{label}</span>
        </button>
      </div>
    </>
  );
}
