import { HandUnderline } from "@/components/HandUnderline";
import { PrinterMark } from "@/components/PrinterMark";
import { cn } from "@/lib/utils";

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
      <PrinterMark mark="book" selected className="w-16" />
      <p className="mt-6 font-serif text-[26px] leading-tight md:text-[34px]">
        Your library is empty
      </p>
      <p className="mx-auto mt-3 max-w-sm text-[14px] text-muted-foreground">
        Drop EPUB files anywhere on this page, or add them from your files.
      </p>
      <div className="mt-5 flex items-center gap-3">
        <PrinterMark mark="pointer" className="w-10" />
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
