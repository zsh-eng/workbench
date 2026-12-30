import { useBookRating } from "@/components/BookRating";
import { READING_STATUS_OPTIONS, READING_STATUS_LABELS } from "@/components/reading-status";
import { RemoveBookDialog } from "@/components/RemoveBookDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, Star, Trash2 } from "lucide-react";
import { useReadingStatus } from "@/hooks/use-reading-status";
import { useSync } from "@/hooks/use-sync";
import { useToast } from "@/hooks/use-toast";
import type { Book, ReadingStatus } from "@/lib/db";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

/** Used by Reader tools and by the isolated sample book on the Design page. */
export function BookActionsMenu({
  status,
  pending,
  onStatus,
  onRate,
  rated,
  onRemove,
}: {
  status: ReadingStatus | null;
  pending?: boolean;
  onStatus: (status: ReadingStatus) => void;
  onRate?: () => void;
  rated?: boolean;
  onRemove?: () => void;
}) {
  const current = status ?? "want-to-read";
  const label = READING_STATUS_LABELS[current];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Reading status: ${label}`}
        className="inline-flex -my-1.5 h-11 items-center gap-1 rounded-full px-2 text-[14px] font-medium text-foreground outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60 active:bg-foreground/[0.07]"
      >
        <span className="highlighter-underline">{label}</span>
        <ChevronDown className="-mr-0.5 size-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={2} className="w-[222px] p-1.5">
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(value) => onStatus(value as ReadingStatus)}
        >
          {READING_STATUS_OPTIONS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              disabled={pending}
              checkmark
              closeOnClick
              className="min-h-11 gap-3 pr-9 pl-3 text-base [&>span:first-child]:right-3 [&>span:first-child]:left-auto"
            >
              <Icon className="size-[19px]" />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {(onRate || onRemove) && <DropdownMenuSeparator className="mx-3 my-1" />}
        {onRate && (
          <DropdownMenuItem className="min-h-11 gap-3 text-base" onClick={onRate}>
            <Star className="size-[19px] text-current" />
            {rated ? "Edit rating…" : "Rate book…"}
          </DropdownMenuItem>
        )}
        {onRemove && (
          <DropdownMenuItem
            className="min-h-11 gap-3 text-base"
            variant="destructive"
            onClick={onRemove}
          >
            <Trash2 className="size-[19px]" />
            Remove book…
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ReaderBookActions({ book, onRate }: { book: Book; onRate: () => void }) {
  const navigate = useNavigate();
  const [removeOpen, setRemoveOpen] = useState(false);

  const { toast } = useToast();
  const { deleteBook } = useSync();
  const { status, isLoading, setStatusAsync, isUpdating, pendingStatus } = useReadingStatus(
    book.id,
  );
  const rating = useBookRating(book.id);
  const displayStatus = pendingStatus ?? status;

  const handleSelectStatus = (nextStatus: ReadingStatus) => {
    if (nextStatus === (displayStatus ?? "want-to-read") || isUpdating) return;

    // The updated label remains visible when the menu closes.
    void setStatusAsync(nextStatus).catch(() => {
      toast({ message: "Couldn’t change reading status.", variant: "destructive" });
    });
  };

  const confirmRemove = async () => {
    await deleteBook(book.id);
    toast({ id: "book-removed", message: "Removed book from library." });
    void navigate("/");
  };

  return (
    <>
      <BookActionsMenu
        status={displayStatus}
        pending={isUpdating || isLoading}
        onStatus={handleSelectStatus}
        onRate={onRate}
        rated={!!rating}
        onRemove={() => setRemoveOpen(true)}
      />
      <RemoveBookDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        bookTitle={book.title}
        onConfirm={confirmRemove}
      />
    </>
  );
}
