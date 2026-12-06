import {
  InkChoices,
  SettingsRow,
} from "@/components/appearance/settings-layout";
import type { ReaderTablesMode } from "./data/chapter-tables";
import {
  getReaderTablesMode,
  setReaderTablesPreference,
  useReaderTablesPreference,
} from "./tables-preference";

const MODES: { value: ReaderTablesMode; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "grid", label: "Grid" },
  { value: "flat", label: "Paragraph" },
];

/**
 * Appearance → Page row (Debug mode only): Auto reads tables as grids in
 * chapters up to a cell limit, Grid and Paragraph read every chapter's
 * tables one way. The choice changes how chapters parse, so the Reader
 * opens again with it, without a `?tables=` that would override it.
 */
export function TablesRow() {
  useReaderTablesPreference();
  // What the Reader shows, `?tables=` included.
  const mode = getReaderTablesMode();
  return (
    <SettingsRow
      label={
        <span className="flex items-center gap-2">
          Tables
          <span className="rounded-full border border-border/70 px-1.5 py-px text-[10px] font-medium text-muted-foreground">
            Debug
          </span>
        </span>
      }
    >
      <InkChoices
        label="Tables"
        value={mode}
        options={MODES}
        onChange={(chosen) => {
          if (chosen === mode) return;
          setReaderTablesPreference(chosen);
          const url = new URL(window.location.href);
          if (url.searchParams.has("tables")) {
            url.searchParams.delete("tables");
            window.location.replace(url.href);
          } else window.location.reload();
        }}
      />
    </SettingsRow>
  );
}
