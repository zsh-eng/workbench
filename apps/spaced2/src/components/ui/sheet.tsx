import { DetentSheet } from "@workbench/elements/detent-sheet";
import type { ReactNode } from "react";
import "./sheet.css";

/**
 * A bottom sheet on a phone: the one Reader and Arctic use
 * (`@workbench/elements/detent-sheet`). It opens, closes and follows a
 * finger on UIKit's springs, floats inset from the screen's edges, and is
 * modal: the page turns inert, focus stays inside, and a press outside or
 * Escape closes it. Wider windows use a dialog instead.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  showTitle = true,
  snapPoints,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names the sheet; shown in its top row unless `showTitle` is false. */
  title: string;
  showTitle?: boolean;
  /** Heights where it rests, smallest first; omit to fit the content. */
  snapPoints?: (number | string)[];
  children: ReactNode;
}) {
  return (
    <DetentSheet
      isOpen={open}
      onOpenChange={onOpenChange}
      title={title}
      titleHidden={!showTitle}
      titleClassName="text-lg font-semibold tracking-tight"
      snapPoints={snapPoints}
    >
      {children}
    </DetentSheet>
  );
}
