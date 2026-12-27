import { Dialog } from "@base-ui/react/dialog";
import { BookOpenText, X } from "lucide-react";
import { useCallback, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { readerPath } from "@/lib/book-url";
import type { Book } from "@/lib/db";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";
import { installCoverHover } from "./cover-hover";

export function CoverPreview({
  book,
  open,
  onOpenChange,
  source,
  children,
}: {
  book: Book;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: RefObject<HTMLAnchorElement | null>;
  children: ReactNode;
}) {
  const mount = useCallback(
    (popup: HTMLDivElement | null) => {
      if (!popup) return;
      const origin = source.current
        ?.querySelector("[data-preview-source]")
        ?.getBoundingClientRect();
      const target = popup.querySelector("[data-jacket]")?.getBoundingClientRect();
      if (origin?.width && target?.width) {
        const x = origin.left + origin.width / 2 - target.left - target.width / 2;
        const y = origin.top + origin.height / 2 - target.top - target.height / 2;
        popup.style.setProperty(
          "--from-cover",
          "translate(" + x + "px," + y + "px) scale(" + origin.width / target.width + ")",
        );
      }
      return installCoverHover(popup);
    },
    [source],
  );
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/75 transition-opacity duration-300 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 motion-reduce:transition-none" />
        <Dialog.Popup
          ref={mount}
          data-cover-preview=""
          finalFocus={source}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-9 outline-none"
          onClick={(event) => {
            if (event.target === event.currentTarget) onOpenChange(false);
          }}
        >
          <Dialog.Title className="sr-only">Cover of {book.title}</Dialog.Title>
          <Dialog.Close
            aria-label="Close preview"
            className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 z-10 grid size-11 place-items-center rounded-full bg-black/40 text-white hover:bg-black/60"
          >
            <X size={19} />
          </Dialog.Close>
          <div className="cover-flight w-[min(72vw,41dvh,400px)]">{children}</div>
          <Link
            to={readerPath(book.id, book.title)}
            className="flex items-center gap-2 rounded-full bg-white px-5 py-3 text-sm font-medium text-black"
            onClick={() => {
              enterReadingFullscreen();
              beginReaderTrace({
                bookId: book.id,
                bookTitle: book.title,
                source: "library-preview",
              });
            }}
          >
            <BookOpenText size={17} />
            Open book
          </Link>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
