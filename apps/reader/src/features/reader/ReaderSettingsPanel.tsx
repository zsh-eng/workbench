import { PaperChoices, PaperModeTiles } from "@/components/appearance/Paper";
import {
  BookStylesRows,
  JustifyRow,
  LineSpacingRow,
  PageSwitchRows,
  ReadingFontChoices,
  TextSizeRow,
} from "@/components/appearance/ReadingControls";
import {
  SettingsGroup,
  SettingsSection,
  SteadyLabel,
} from "@/components/appearance/settings-layout";
import { TypeSample } from "@/components/appearance/TypeSample";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ReaderSettings } from "@/types/reader.types";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type ReaderSettingsPanelTab = "type" | "layout" | "theme";

interface ReaderSettingsPanelProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  activeTab: ReaderSettingsPanelTab;
  onActiveTabChange: (tab: ReaderSettingsPanelTab) => void;
  /** Pages or Scroll (Debug mode); shown first in the Layout tab. */
  layoutControl?: ReactNode;
  /** Highlights; shown after the paper in the Paper tab. */
  paperControl?: ReactNode;
  className?: string;
}

interface ReaderSettingsListProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  /** Pages or Scroll (Debug mode); shown first in the layout section. */
  layoutControl?: ReactNode;
  /** Highlights; shown after the paper. */
  paperControl?: ReactNode;
  className?: string;
}

const TABS: { value: ReaderSettingsPanelTab; label: string }[] = [
  { value: "type", label: "Type" },
  { value: "layout", label: "Page" },
  { value: "theme", label: "Paper" },
];

/**
 * A tab as words: the open one in ink at medium weight on the highlighter's
 * underline, as the app's top tabs are; the others muted. Each still takes
 * a third of the row's width, so the target stays wide.
 */
const TAB =
  "h-10 rounded-lg border-0 px-2 text-[14px] font-normal text-muted-foreground shadow-none hover:text-foreground data-[active]:bg-transparent data-[active]:font-medium data-[active]:text-foreground data-[active]:shadow-none dark:text-muted-foreground dark:data-[active]:border-transparent dark:data-[active]:bg-transparent";

export function ReaderSettingsPanel({
  settings,
  onUpdateSettings,
  activeTab,
  onActiveTabChange,
  layoutControl,
  paperControl,
  className,
}: ReaderSettingsPanelProps) {
  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) =>
        onActiveTabChange(value as ReaderSettingsPanelTab)
      }
      className={cn(
        "mt-1 flex h-[30rem] min-h-0 w-full max-w-full flex-col gap-0 overflow-x-hidden",
        className,
      )}
    >
      <TabsList className="mx-auto mb-2 grid h-auto w-full max-w-[18rem] shrink-0 grid-cols-3 rounded-none bg-transparent p-0">
        {TABS.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value} className={TAB}>
            <span
              className={cn(activeTab === tab.value && "highlighter-underline")}
            >
              <SteadyLabel>{tab.label}</SteadyLabel>
            </span>
          </TabsTrigger>
        ))}
      </TabsList>

      {/* This region stays content-sized until the sheet reaches its viewport
          cap, then becomes the scroll container instead of truncating the
          active settings panel at a fixed intermediate height. Controls run
          to the sheet's edge: no fade and no home indicator inset, which
          made the sheet look cramped. The inset is the content's, so a
          face's hover and focus can reach past the text into it. */}
      <ScrollArea
        className="min-h-0 w-full max-w-full flex-1"
        viewportClassName="overflow-x-hidden [mask-image:none] [-webkit-mask-image:none]"
        contentClassName="min-w-0 max-w-full overflow-x-hidden px-4 pb-4"
      >
        {/* Type stays short, so the page shows above the sheet while the
            face and size change; the book's own styles go with the page. */}
        <TabsContent value="type" className="mt-0">
          <TypeGroup settings={settings} onUpdateSettings={onUpdateSettings} />
        </TabsContent>
        <TabsContent value="layout" className="mt-0 space-y-5">
          <PageGroup
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            layoutControl={layoutControl}
          />
          <BookStylesGroup
            settings={settings}
            onUpdateSettings={onUpdateSettings}
          />
        </TabsContent>
        <TabsContent value="theme" className="mt-0 space-y-5">
          <PaperGroup />
          {paperControl}
        </TabsContent>
      </ScrollArea>
    </Tabs>
  );
}

interface GroupProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

function PaperGroup() {
  return (
    <SettingsSection compact title="Paper">
      <SettingsGroup compact>
        <div className="py-3">
          <PaperModeTiles compact />
        </div>
        <PaperChoices compact />
      </SettingsGroup>
    </SettingsSection>
  );
}

function TypeGroup({ settings, onUpdateSettings }: GroupProps) {
  return (
    <SettingsSection compact title="Type">
      <SettingsGroup compact>
        <ReadingFontChoices
          compact
          value={settings.fontFamily}
          onChange={(fontFamily) => onUpdateSettings({ fontFamily })}
        />
        <TextSizeRow settings={settings} onUpdateSettings={onUpdateSettings} />
        <LineSpacingRow
          settings={settings}
          onUpdateSettings={onUpdateSettings}
        />
        <JustifyRow
          compact
          settings={settings}
          onUpdateSettings={onUpdateSettings}
        />
      </SettingsGroup>
    </SettingsSection>
  );
}

function PageGroup({
  settings,
  onUpdateSettings,
  layoutControl,
}: GroupProps & { layoutControl?: ReactNode }) {
  return (
    <SettingsSection compact title="Page">
      <SettingsGroup compact>
        {layoutControl}
        <PageSwitchRows
          compact
          settings={settings}
          onUpdateSettings={onUpdateSettings}
        />
      </SettingsGroup>
    </SettingsSection>
  );
}

function BookStylesGroup({ settings, onUpdateSettings }: GroupProps) {
  return (
    <SettingsSection compact title="The book's own styles">
      <SettingsGroup compact>
        <BookStylesRows
          compact
          settings={settings}
          onUpdateSettings={onUpdateSettings}
        />
      </SettingsGroup>
    </SettingsSection>
  );
}

/**
 * Desktop settings: a sample page pinned under the tabs, set as the books
 * are, and every setting in one list that scrolls beneath it.
 */
export function ReaderSettingsList({
  settings,
  onUpdateSettings,
  layoutControl,
  paperControl,
  className,
}: ReaderSettingsListProps) {
  return (
    <div
      className={cn(
        "flex h-full min-h-0 w-full max-w-full flex-col overflow-x-hidden",
        className,
      )}
    >
      <div className="relative z-10 shrink-0 px-3 pt-1">
        <TypeSample settings={settings} variant="panel" className="h-52" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-full h-4 bg-gradient-to-b from-background/90 to-transparent"
        />
      </div>
      <ScrollArea
        className="min-h-0 w-full max-w-full flex-1"
        viewportClassName="overflow-x-hidden [mask-image:none] [-webkit-mask-image:none]"
        contentClassName="min-w-0 max-w-full overflow-x-hidden"
      >
        <div className="space-y-5 px-3 pt-4 pb-4">
          <PaperGroup />
          {paperControl}
          <TypeGroup settings={settings} onUpdateSettings={onUpdateSettings} />
          <PageGroup
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            layoutControl={layoutControl}
          />
          <BookStylesGroup
            settings={settings}
            onUpdateSettings={onUpdateSettings}
          />
        </div>
      </ScrollArea>
    </div>
  );
}
