import type { Thread } from "@/shared/threads";
import { ArchivedPage } from "@/v2/app/pages/ArchivedPage";
import type { DraftPage } from "@/v2/behaviors/main-mode";
import type { PageName } from "@/v2/app/types";
import { DashboardsPage } from "@/v2/app/pages/dashboards/DashboardsPage";
import { PullRequestsPage } from "@/v2/app/pages/pulls/PullRequestsPage";
import { SettingsPage } from "@/v2/app/pages/settings/SettingsPage";
import { SourcesPage } from "@/v2/app/pages/SourcesPage";
import { UsagePage } from "@/v2/app/pages/UsagePage";
import type { ThemeChoice } from "@/v2/app/use-theme-mode";

interface PageViewProps {
  page: Exclude<PageName, "new" | DraftPage>;
  threads: readonly Thread[];
  /** The appearance preference shown in Settings. */
  theme: ThemeChoice;
  onThemeChange: (theme: ThemeChoice) => void;
  /** The thread that shows a review that a pull request opened as, once the list has it. */
  threadOfReview: (reviewId: string, withAgent: boolean) => string | undefined;
  /** A pull request opened as a review: its thread shows. */
  onOpenThread: (threadId: string) => void;
  /** Opens the Sources page inside the window. */
  onOpenSources: () => void;
  /** Opens the Obsidian notes picker. */
  onOpenNotes: () => void;
}

/** The page that the sidebar's footer or Settings opened, in the main column. */
export function PageView({
  page,
  threads,
  theme,
  onThemeChange,
  threadOfReview,
  onOpenThread,
  onOpenSources,
  onOpenNotes,
}: PageViewProps) {
  switch (page) {
    case "archived":
      return <ArchivedPage threads={threads} onOpenThread={onOpenThread} />;
    case "pulls":
      return <PullRequestsPage threadOf={threadOfReview} onOpenThread={onOpenThread} />;
    case "dashboards":
      return <DashboardsPage />;
    case "usage":
      return <UsagePage />;
    case "settings":
      return (
        <SettingsPage theme={theme} onThemeChange={onThemeChange} onOpenSources={onOpenSources} />
      );
    case "sources":
      return <SourcesPage onOpenNotes={onOpenNotes} />;
  }
}
