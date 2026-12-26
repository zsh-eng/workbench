import type { ImportedSource } from "@/features/journal/snapshot";
import { PlaceViews } from "@/components/PlaceViews";
import { BookCover, useCoverRequest } from "@/features/library/LibraryBooks";
import type { Book } from "@/lib/db";
import type { AnnotationColor } from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";

const VIEWS = [
  { value: "books", label: "Books", mark: "book" },
  { value: "passages", label: "Passages", mark: "quotes" },
  { value: "recent", label: "Recent", mark: "time" },
] as const;
export type View = (typeof VIEWS)[number]["value"];

export function HighlightViews({
  value,
  onChange,
}: {
  value: View;
  onChange: (view: View) => void;
}) {
  return <PlaceViews label="Highlights view" choices={VIEWS} value={value} onChange={onChange} />;
}

type Preview = {
  createdAt: number | null;
  imported?: ImportedSource;
  passage: string | null;
  note: string | null;
  color: AnnotationColor | null;
};

export function passageInk(color: AnnotationColor | null) {
  return color && color !== "invisible"
    ? `var(--${color}-secondary)`
    : "color-mix(in oklab, var(--foreground) 18%, transparent)";
}

export type PassageBook =
  | Book
  | { id: string; title: string; author: string; importedCover: string | null };

export function PassageCover({
  book,
  coverUrl,
  className,
}: {
  book: PassageBook;
  coverUrl?: string;
  className: string;
}) {
  if ("importedCover" in book)
    return book.importedCover ? (
      <img
        alt=""
        src={book.importedCover}
        loading="lazy"
        className={cn(className, "object-cover")}
      />
    ) : (
      <span
        aria-hidden
        className={cn(className, "grid place-items-center bg-muted font-serif text-xl")}
      >
        {book.title[0]}
      </span>
    );
  return <BookCover book={book} coverUrl={coverUrl} compact className={className} />;
}
/** One row per book. The most recently saved excerpt is often near the end
 * of the book, while the passages themselves stay in reading order. */
export function BookPreview({
  book,
  latest,
  count,
  date,
  coverUrl,
  requestCover,
  onSelect,
}: {
  book: PassageBook;
  latest: Preview;
  count: number;
  date: string;
  coverUrl: string | undefined;
  requestCover: (book: Book) => void;
  onSelect: () => void;
}) {
  const coverRef = useCoverRequest(
    "importedCover" in book ? undefined : book,
    coverUrl,
    requestCover,
  );
  return (
    <li className="group/row">
      <button
        ref={coverRef}
        type="button"
        data-book={book.id}
        onClick={onSelect}
        className="group -mx-2 flex w-[calc(100%+1rem)] items-center gap-4 rounded-2xl px-2 text-left outline-none transition-colors duration-150 hover:bg-foreground/[0.035] focus-visible:ring-2 focus-visible:ring-ring active:bg-foreground/[0.065] md:gap-5"
      >
        <PassageCover
          book={book}
          coverUrl={coverUrl}
          className="aspect-[2/3] w-[52px] shrink-0 rounded-[3px] shadow-sm motion-safe:transition-transform motion-safe:duration-200 group-active:scale-95 md:w-[60px]"
        />
        <span className="min-w-0 flex-1 border-b border-border/70 py-3.5 group-last/row:border-transparent md:py-4">
          <span className="flex items-baseline gap-3">
            <span className="truncate font-serif text-[20px] leading-tight tracking-[-0.015em] md:text-[22px]">
              {book.title}
            </span>
            <time
              dateTime={
                latest.createdAt === null ? undefined : new Date(latest.createdAt).toISOString()
              }
              className="ml-auto shrink-0 text-[12px] text-muted-foreground"
            >
              {date}
            </time>
          </span>
          <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
            {latest.imported && latest.imported + " · "}
            {book.author}
          </span>
          <span className="mt-2 flex items-center gap-3">
            <span className="flex min-w-0 flex-1 gap-2">
              <span
                aria-hidden="true"
                className="my-[2px] w-[3px] shrink-0 rounded-full"
                style={{ background: passageInk(latest.color) }}
              />
              <span
                className={cn(
                  "line-clamp-2 break-words text-foreground/75",
                  latest.note
                    ? "text-[14px] leading-5"
                    : "font-serif text-[16px] leading-5 md:text-[17px] md:leading-[22px]",
                )}
              >
                {latest.note || latest.passage}
              </span>
            </span>
            <span className="min-w-6 shrink-0 rounded-full bg-foreground/[0.055] px-1.5 py-1 text-center font-numeric text-[12px] leading-4 text-muted-foreground tabular-nums">
              {count}
              <span className="sr-only">{count === 1 ? " passage" : " passages"}</span>
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}
