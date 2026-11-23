import { DetentSheet } from "@workbench/elements/detent-sheet";
import type { ReactNode } from "react";
import "./sheet.css";

export type SheetProps = {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Names the sheet for assistive technology; shown when `heading` is set. */
  title: string;
  heading?: boolean;
  /**
   * Visible heights where the sheet rests, smallest first: pixels, or a
   * percentage of the sheet. It opens at the first and can always be dragged
   * to full height. Omit them for a sheet that fits its content.
   *
   * The phone keyboard would cover a lower detent, so a sheet with detents
   * rises to full height when a field takes focus, and puts the keyboard
   * away when it is dragged lower.
   */
  snapPoints?: (number | string)[];
  /** The content's height changes while it shows, as Notes' does. */
  fit?: boolean;
  /** Dims the page. A sheet that changes the page, as Text does, leaves it in view. */
  dim?: boolean;
  children: ReactNode;
};

/**
 * A bottom sheet: the one Reader and Spaced use
 * (`@workbench/elements/detent-sheet`). Opening, closing, detents and a
 * finger's release run on UIKit's springs as transforms, and one gesture
 * carries from the sheet into its list and back. Below full height it
 * floats, inset from the screen's edges. Arctic shows sheets only in a
 * compact window (`useCompact` in surface.tsx). It is modal: the page turns
 * inert, focus stays inside, and a press outside or Escape closes it.
 */
export function Sheet({
  isOpen,
  onOpenChange,
  title,
  heading = false,
  snapPoints,
  fit,
  dim = true,
  children,
}: SheetProps) {
  return (
    <DetentSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={title}
      titleHidden={!heading}
      titleClassName="sheet-title"
      snapPoints={snapPoints}
      fit={fit}
      dim={dim}
    >
      {children}
    </DetentSheet>
  );
}
