import { RatingStars } from "@/components/BookRating";
import { useFileUrl } from "@/hooks/use-file-url";
import type { Book } from "@/lib/db";
import type { ReactNode } from "react";
import { BookCover } from "./LibraryBooks";

export function BookRatingPanel({
  book,
  coverUrl,
  children,
}: {
  book: Book;
  coverUrl?: string;
  children?: ReactNode;
}) {
  const file = useFileUrl(book.cover?.fileId, { skip: !!coverUrl || !!children });
  return (
    <div className="flex shrink-0 flex-col items-center px-5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] text-center">
      <div className="rating-book">
        <BookCover
          book={book}
          coverUrl={coverUrl ?? file.url}
          className="size-full rounded-[3px]"
        />
      </div>
      <h3 className="mt-4 line-clamp-2 text-balance font-serif text-[22px] leading-[1.12]">
        {book.title}
      </h3>
      <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{book.author}</p>
      {children ?? <RatingStars bookId={book.id} />}
    </div>
  );
}
