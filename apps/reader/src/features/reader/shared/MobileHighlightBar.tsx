import { InkStrokes } from "@/components/InkStrokes";
import type { AnnotationColor } from "@/lib/highlight-constants";

/** The inks for the Notes Island. Choosing the current ink removes the
 * highlight, as on desktop. The island owns placement and keyboard tracking.
 */
export function MobileHighlightBar({
  onColorSelect,
  currentColor,
  onDelete,
}: {
  onColorSelect: (color: AnnotationColor) => void;
  currentColor?: AnnotationColor;
  onDelete?: () => void;
}) {
  return (
    <div
      // A press here reads the selection for the colour (useReaderAnnotations).
      data-selection-tools=""
    >
      <InkStrokes
        label="Highlight colors"
        isChosen={(ink) => ink === currentColor}
        // Keep the native text selection until click commits the action.
        keepSelection
        onChoose={(ink) => {
          if (ink === currentColor) onDelete?.();
          else onColorSelect(ink);
        }}
        nameOf={(ink, chosen) =>
          chosen && onDelete ? "Remove highlight" : `Highlight with ${ink}`
        }
        // 40 px targets, side by side, as the island's circles had.
        targetClassName="size-10"
      />
    </div>
  );
}
