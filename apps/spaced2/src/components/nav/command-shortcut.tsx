import { useReviewActionTarget } from "@/components/hooks/use-review-action-target";
import { useCards, useCurrentCard } from "@/components/hooks/query";
import { DeferredDialog, lazyDialog } from "@/components/deferred-dialog";
import { Suspense, useEffect, useState } from "react";

const CommandBar = lazyDialog(() => import("./command-bar"));

export default function CommandShortcut() {
  // Capture the selected card at the shortcut, even if the palette takes
  // time to load. Keep the palette mounted after first use for its edit dialog.
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<boolean>();
  const { target, capture, getTarget } = useReviewActionTarget(useCards(), useCurrentCard());
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      if (!open) {
        setQuery("");
        capture();
      }
      setOpen(!open);
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [capture, open]);
  return open === undefined ? null : (
    <Suspense
      fallback={
        <DeferredDialog title="Opening commands…" open={open} onOpenChange={setOpen}>
          <input
            aria-label="Search commands"
            className="bg-transparent text-sm"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </DeferredDialog>
      }
    >
      <CommandBar
        open={open}
        onOpenChange={setOpen}
        query={query}
        onQueryChange={setQuery}
        target={target}
        getTarget={getTarget}
      />
    </Suspense>
  );
}
