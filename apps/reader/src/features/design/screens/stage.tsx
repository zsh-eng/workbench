import { DeviceModel } from "@/features/devices/DeviceModel";
import { InkChoices, SettingsGroup, SettingsRow } from "@/components/appearance/settings-layout";
import { TextSizeRow } from "@/components/appearance/ReadingControls";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { PAPER_LABELS } from "@/lib/reader-papers";
import { cn } from "@/lib/utils";
import { READER_FONT_SIZE_DEFAULT_PX, type ReaderTheme } from "@/types/reader.types";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Tile, TileHead } from "../bento";
import { DEVICES, PAPERS, type DeviceId, type FrameData, type FrameStage } from "./frames";

/**
 * The stage: the device, the paper, the data and the text size that every
 * frame on the page follows. The paper follows the page's own until the
 * visitor chooses one here; the rest start as Reader starts.
 */
interface Stage {
  device: DeviceId;
  /** What each frame is told: its paper, size and data. */
  frame: FrameStage;
  /** True once the visitor has chosen a paper here. */
  paperChosen: boolean;
  setDevice: (device: DeviceId) => void;
  setPaper: (paper: ReaderTheme) => void;
  setData: (data: FrameData) => void;
  setSize: (size: number) => void;
}

const StageContext = createContext<Stage | null>(null);

export function StageProvider({ children }: { children: ReactNode }) {
  const { settings } = useReaderSettings();
  const [device, setDevice] = useState<DeviceId>("phone");
  const [paper, setPaper] = useState<ReaderTheme | null>(null);
  const [data, setData] = useState<FrameData>("sample");
  const [size, setSize] = useState(READER_FONT_SIZE_DEFAULT_PX);
  const shown = paper ?? settings.theme;
  const stage = useMemo<Stage>(
    () => ({
      device,
      frame: { paper: shown, size, data },
      paperChosen: paper !== null,
      setDevice,
      setPaper,
      setData,
      setSize,
    }),
    [data, device, paper, shown, size],
  );
  return <StageContext.Provider value={stage}>{children}</StageContext.Provider>;
}

export function useStage(): Stage {
  const stage = useContext(StageContext);
  if (!stage) throw new Error("useStage needs a StageProvider.");
  return stage;
}

const DEVICE_ART = { phone: "iphone", tablet: "ipad", desktop: "macbook" } as const;

const DATA_CHOICES = [
  { value: "sample", label: "Sample" },
  { value: "empty", label: "Empty" },
  { value: "yours", label: "Yours" },
] as const satisfies readonly { value: FrameData; label: string }[];

/** The stage, as a tile: the controls every frame on the page follows. */
export function StageTile() {
  const stage = useStage();
  const { settings } = useReaderSettings();
  return (
    <Tile
      place={[9, 4, 1, 3]}
      label="The stage"
      className="flex flex-col justify-between gap-5 px-6 pt-6 pb-2 md:px-7 md:pt-7"
    >
      <TileHead label="The stage" />
      <div
        role="group"
        aria-label="Device"
        className="mx-auto grid w-full max-w-[426px] grid-cols-3 items-end gap-1"
      >
        {(Object.keys(DEVICES) as DeviceId[]).map((id) => {
          const chosen = stage.device === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={chosen}
              onClick={() => stage.setDevice(id)}
              className="group flex cursor-pointer flex-col items-center gap-1.5 rounded-md pb-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <DeviceModel
                kind={DEVICE_ART[id]}
                motion={chosen ? "preview" : undefined}
                className={cn(
                  "aspect-square max-w-full transition-opacity group-hover:opacity-100 motion-reduce:transition-none",
                  id === "phone" ? "w-[76px]" : id === "tablet" ? "w-[90px]" : "w-[106px]",
                  !chosen && "opacity-70",
                )}
              />
              <span
                className={cn(
                  "text-[13px] leading-none",
                  chosen
                    ? "highlighter-underline font-medium text-foreground"
                    : "text-muted-foreground group-hover:text-foreground",
                )}
              >
                {DEVICES[id].label}
              </span>
            </button>
          );
        })}
      </div>
      <SettingsGroup compact>
        <SettingsRow label="Paper">
          <div role="group" aria-label="Paper" className="flex gap-2.5">
            {PAPERS.map(({ id }) => {
              const chosen = stage.frame.paper === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={chosen}
                  aria-label={PAPER_LABELS[id]}
                  title={PAPER_LABELS[id]}
                  onClick={() => stage.setPaper(id)}
                  className="relative -my-2 cursor-pointer rounded-[5px] py-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                >
                  {/* The swatch takes its paper's own tokens; its edge is the tile's. */}
                  <span
                    aria-hidden="true"
                    className="block rounded-[4px] ring-1 ring-foreground/15"
                  >
                    <span className={cn(id, "block h-5 w-[30px] rounded-[4px] bg-background")} />
                  </span>
                  {chosen && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-[3px] h-[1.5px] rounded-full bg-foreground"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </SettingsRow>
        <SettingsRow
          label="Data"
          description={
            stage.frame.data === "yours"
              ? "This device’s own books, copied into these frames for this visit only. Nothing is sent."
              : undefined
          }
        >
          <InkChoices
            label="Data"
            value={stage.frame.data}
            options={DATA_CHOICES}
            onChange={stage.setData}
          />
        </SettingsRow>
        <TextSizeRow
          settings={{
            ...settings,
            fontSize: stage.frame.size ?? READER_FONT_SIZE_DEFAULT_PX,
          }}
          onUpdateSettings={(change) => {
            if (change.fontSize !== undefined) stage.setSize(change.fontSize);
          }}
        />
      </SettingsGroup>
    </Tile>
  );
}
