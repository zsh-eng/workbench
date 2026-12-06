import {
  InkChoices,
  SettingsRow,
} from "@/components/appearance/settings-layout";
import { BookOpen, ScrollText } from "lucide-react";
import type { ReactNode } from "react";
import type { ReadingMode } from "./reading-mode-preference";

const OPTIONS: { value: ReadingMode; label: string; icon: ReactNode }[] = [
  {
    value: "pages",
    label: "Pages",
    icon: <BookOpen className="size-3.5" aria-hidden="true" />,
  },
  {
    value: "scroll",
    label: "Scroll",
    icon: <ScrollText className="size-3.5" aria-hidden="true" />,
  },
];

/**
 * Appearance row: read in pages or in one scrolling column per chapter,
 * like Apple Books' Scrolling View. It leads the Page settings: it changes
 * how the whole book reads, so it comes before the rest of the page.
 */
export function ReadingLayoutRow({
  value,
  onChange,
  disabled = false,
}: {
  value: ReadingMode;
  onChange: (mode: ReadingMode) => void;
  disabled?: boolean;
}) {
  return (
    <div data-reading-layout-row={value}>
      <SettingsRow label="Reading view">
        <InkChoices
          label="Reading view"
          value={value}
          options={OPTIONS}
          onChange={onChange}
          disabled={disabled}
        />
      </SettingsRow>
    </div>
  );
}
