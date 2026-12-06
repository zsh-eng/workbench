import type { PageName } from "@/v2/app/types";
import { DashboardsPage } from "@/v2/app/pages/dashboards/DashboardsPage";
import { SettingsPage } from "@/v2/app/pages/settings/SettingsPage";
import { UsagePage } from "@/v2/app/pages/UsagePage";
import type { MedThemeMode } from "@/v2/theme/tokens";

interface PageViewProps {
  page: PageName;
  /** The window's theme, which Settings shows and changes, and classic's charts take. */
  theme: MedThemeMode;
  onThemeChange: (theme: MedThemeMode) => void;
}

/** The page that the sidebar's footer opened, in the main column. */
export function PageView({ page, theme, onThemeChange }: PageViewProps) {
  switch (page) {
    case "dashboards":
      return <DashboardsPage theme={theme} />;
    case "usage":
      return <UsagePage />;
    case "settings":
      return <SettingsPage theme={theme} onThemeChange={onThemeChange} />;
  }
}
