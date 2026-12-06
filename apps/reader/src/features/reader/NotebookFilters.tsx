import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@/components/ui/segmented-controls";
import { InkStrokes } from "@/components/InkStrokes";
import type { HighlightColor } from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";

export type NotebookKindFilter = "all" | "notes" | "highlights";

/** Notebook filters: entry type, and any number of highlight colours. No
 * colour selected shows every colour. */
export function NotebookFilters({
  kind,
  colors,
  onKindChange,
  onColorsChange,
  className,
}: {
  kind: NotebookKindFilter;
  colors: HighlightColor[];
  onKindChange: (kind: NotebookKindFilter) => void;
  onColorsChange: (colors: HighlightColor[]) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3 px-4 pb-2", className)}>
      <SegmentedToggleGroup
        aria-label="Show"
        value={kind}
        onValueChange={(value) => {
          if (value) onKindChange(value as NotebookKindFilter);
        }}
        className="h-8 shrink-0 overflow-visible rounded-full bg-secondary/50 p-0.5"
      >
        {(
          [
            ["all", "All"],
            ["highlights", "Highlights"],
            ["notes", "Notes"],
          ] as const
        ).map(([value, label]) => (
          <SegmentedToggleGroupItem
            key={value}
            value={value}
            // Distinct from the sidebar's Notes and Highlights tabs.
            aria-label={`Show ${label.toLowerCase()}`}
            className="relative h-7 flex-none rounded-full px-3 text-[13px] font-medium before:absolute before:content-[''] before:-inset-y-2 text-muted-foreground data-[pressed]:text-foreground"
          >
            {label}
          </SegmentedToggleGroupItem>
        ))}
      </SegmentedToggleGroup>
      <InkStrokes
        label="Filter by colour"
        // The last stroke's end, not its target's, meets the padding.
        className="-mr-1 ml-auto"
        size="small"
        dimOthers
        isChosen={(ink) => colors.includes(ink)}
        onChoose={(ink) =>
          onColorsChange(
            colors.includes(ink)
              ? colors.filter((color) => color !== ink)
              : [...colors, ink],
          )
        }
        nameOf={(ink) => `${ink[0].toUpperCase()}${ink.slice(1)} highlights`}
      />
    </div>
  );
}
