import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { lazy, type ComponentType, type ReactNode } from "react";

type DialogState = { open: boolean; onOpenChange: (open: boolean) => void };

// While the chunk is in flight, keystrokes belong to the dialog. In
// particular, a number typed in the search box must never grade a card.
export function DeferredDialog({
  title,
  children,
  ...state
}: DialogState & { title: string; children?: ReactNode }) {
  return (
    <Dialog {...state}>
      <DialogContent
        animate={false}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
      >
        <DialogTitle className="text-sm font-medium">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function lazyDialog<Props extends DialogState>(
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  return lazy(async () => {
    try {
      return await load();
    } catch (error) {
      // A different tab may already have activated a newer worker. Keep
      // the review alive and leave the decision to reload with the user.
      console.error("Could not load dialog", error);
      return {
        default: function Unavailable({ open, onOpenChange }: Props) {
          return (
            <DeferredDialog
              open={open}
              onOpenChange={onOpenChange}
              title="Could not open this dialog"
            >
              <p className="text-sm">
                Check your connection and reload Spaced when you finish reviewing.
              </p>
            </DeferredDialog>
          );
        },
      };
    }
  });
}
