import { cn } from "@/lib/utils";
import { Delete, Globe, Mic } from "lucide-react";
import type { RefObject } from "react";

/*
 * A drawn keyboard, for the Notes and the keyboard idea in a browser that
 * has none, so the motion can be judged on a desktop. Its keys type into
 * the field. A phone never shows it: its own keyboard comes.
 */

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

const KEY =
  "grid h-[42px] place-items-center rounded-[9px] bg-background text-[21px] shadow-[0_1px_0_color-mix(in_srgb,var(--foreground)_22%,transparent)] active:bg-foreground/10";

export function DrawnKeyboard({
  fieldRef,
}: {
  fieldRef: RefObject<HTMLTextAreaElement | null>;
}) {
  // The keys keep the field's focus: a pointer down on one is not a click
  // away from the field.
  const type = (text: string | null) => {
    const field = fieldRef.current;
    if (!field) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    if (text === null)
      field.setRangeText(
        "",
        start === end ? Math.max(0, start - 1) : start,
        end,
        "end",
      );
    else field.setRangeText(text, start, end, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const key = (label: string, text: string | null = label, more = "") => (
    <button
      key={label}
      type="button"
      tabIndex={-1}
      onPointerDown={(event) => {
        event.preventDefault();
        type(text);
      }}
      className={cn(KEY, "min-w-0 flex-1", more)}
    >
      {label}
    </button>
  );
  return (
    <div className="flex h-full flex-col rounded-t-[26px] bg-foreground/[0.07] px-1.5 pt-3 select-none">
      <div className="flex flex-1 flex-col justify-start gap-[11px]">
        <div className="flex gap-[6px]">{[...ROWS[0]].map((c) => key(c))}</div>
        <div className="flex gap-[6px] px-[5%]">
          {[...ROWS[1]].map((c) => key(c))}
        </div>
        <div className="flex gap-[6px]">
          <span className={cn(KEY, "w-[42px] bg-foreground/10 text-[15px]")}>
            ⇧
          </span>
          <div className="flex min-w-0 flex-1 gap-[6px] px-1.5">
            {[...ROWS[2]].map((c) => key(c))}
          </div>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Delete"
            onPointerDown={(event) => {
              event.preventDefault();
              type(null);
            }}
            className={cn(KEY, "w-[42px] bg-foreground/10")}
          >
            <Delete className="size-5" strokeWidth={1.75} />
          </button>
        </div>
        <div className="flex gap-[6px]">
          <span className={cn(KEY, "w-[88px] bg-foreground/10 text-[15px]")}>
            123
          </span>
          {key("space", " ", "text-[15px]")}
          {key("return", "\n", "max-w-[88px] bg-foreground/10 text-[15px]")}
        </div>
      </div>
      <div className="flex h-[60px] items-start justify-between px-5 pt-2 text-muted-foreground">
        <Globe className="size-6" strokeWidth={1.5} />
        <Mic className="size-6" strokeWidth={1.5} />
      </div>
    </div>
  );
}
