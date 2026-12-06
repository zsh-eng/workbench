import { HandUnderline } from "@/components/HandUnderline";
import { PenMark } from "@/components/PenMark";
import { cn } from "@/lib/utils";

/**
 * The Library with no books: the icon, drawn in ink over its band, and the
 * one action, underlined by the pen, with a hand that points at it.
 */
export function EmptyLibrary({
  onChooseFiles,
  disabled = false,
  className,
}: {
  onChooseFiles: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center py-20 text-center md:py-28",
        className,
      )}
    >
      <PenMark mark="icon" strokeWidth={5} className="w-24" />
      <p className="mt-6 font-serif text-[26px] leading-tight md:text-[34px]">
        Your library is empty
      </p>
      <p className="mx-auto mt-3 max-w-sm text-[14px] text-muted-foreground">
        Drop EPUB files anywhere on this page, or add them from your files.
      </p>
      <div className="mt-5 flex items-center gap-3">
        <PenMark mark="manicule" strokeWidth={6.5} className="w-[46px]" />
        <button
          type="button"
          onClick={onChooseFiles}
          disabled={disabled}
          className="rounded-sm py-2.5 text-[17px] leading-snug font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50"
        >
          <HandUnderline seed="choose-epub-files">
            Choose EPUB files
          </HandUnderline>
        </button>
      </div>
    </div>
  );
}
