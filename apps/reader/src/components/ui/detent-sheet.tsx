import { SURFACE_TITLE_TYPE } from "@/components/type-voices";
import {
  DetentSheet as SharedDetentSheet,
  type DetentSheetProps,
} from "@workbench/elements/detent-sheet";

/**
 * Reader's sheets: the shared compositor-driven sheet
 * (`@workbench/elements/detent-sheet`), with Reader's title type.
 */
export function DetentSheet(props: DetentSheetProps) {
  return <SharedDetentSheet titleClassName={SURFACE_TITLE_TYPE} {...props} />;
}

export {
  SheetBar,
  useDetentSheetActions,
  type DetentSheetActions,
  type DetentSheetProps,
  type DetentSheetSnapPoint,
} from "@workbench/elements/detent-sheet";
