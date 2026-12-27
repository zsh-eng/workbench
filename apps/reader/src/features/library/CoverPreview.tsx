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
      const origin = source.current?.querySelector<HTMLElement>("[data-preview-source]");
      const slot = popup.querySelector<HTMLElement>(".cover-slot");
      const dispose = installCoverHover(popup);
      if (!origin || !slot) return dispose;

      // Measure a stationary box so even an interrupted zoom can reverse
      // without snapping to the centre. Rotation can move both endpoints.
      const measure = () => {
        const from = origin.getBoundingClientRect();
        const to = slot.getBoundingClientRect();
        const visible =
          from.width &&
          from.height &&
          to.width &&
          to.height &&
          from.right > 0 &&
          from.bottom > 0 &&
          from.left < innerWidth &&
          from.top < innerHeight;
        origin.toggleAttribute("data-cover-origin", Boolean(visible));
        if (!visible) {
          slot.style.removeProperty("--from-cover");
          return;
        }
        const x = from.left + from.width / 2 - to.left - to.width / 2;
        const y = from.top + from.height / 2 - to.top - to.height / 2;
        const scale = Math.min(from.width / to.width, from.height / to.height);
        slot.style.setProperty("--from-cover", `translate3d(${x}px,${y}px,0) scale(${scale})`);
      };
      measure();
      // The first mount can arrive already open. Commit the measured start
      // before allowing the CSS transition to run in either direction.
      popup.setAttribute("data-launching", "");
      const frame = requestAnimationFrame(() => {
        measure();
        void slot.offsetWidth;
        popup.removeAttribute("data-launching");
      });
      const observer = new ResizeObserver(measure);
      observer.observe(origin);
      observer.observe(popup);
      observer.observe(slot);
      return () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        origin.removeAttribute("data-cover-origin");
        dispose?.();
      };
    },
    [source],
  );
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/75 transition-opacity duration-[280ms] data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 motion-reduce:transition-none" />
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
          <div className="cover-slot w-[min(72vw,41dvh,400px)]">
            <div className="cover-flight">{children}</div>
          </div>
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
