import { PenMark } from "@/components/PenMark";
import { useEffect } from "react";
import { Bento, Tile } from "../bento";
import { DrawnWord } from "../parts/HeroTile";
import { AccountTile, ArrivalTile, SettingsTile } from "./CornerTiles";
import { HomeTile, ReaderTile } from "./PairTiles";
import { HighlightsTile, LibraryTile, SessionsTile } from "./PhoneTiles";
import { StageProvider, StageTile } from "./stage";
import { StatesTile } from "./StatesTile";
import { sweepDatabases } from "./frame/sweep";

/**
 * Screens: the app itself in frames, each on its own sample books (see
 * docs/DESIGN.md). On a wide window each tile takes its place on the
 * board; narrower, they flow as written: the head and the stage first,
 * then the rest as the board reads.
 */
export function ScreensPage() {
  // Frames that went with a closed tab may have left their databases.
  useEffect(() => {
    void sweepDatabases().catch(() => {});
  }, []);

  return (
    <StageProvider>
      <Bento>
        <HeroTile />
        <StageTile />
        <LibraryTile />
        <ReaderTile />
        <HomeTile />
        <AccountTile />
        <HighlightsTile />
        <SessionsTile />
        <SettingsTile />
        <ArrivalTile />
        <StatesTile />
      </Bento>
    </StageProvider>
  );
}

/** The head of the page: what it shows, and where to set it. */
function HeroTile() {
  return (
    <Tile
      place={[1, 8, 1, 3]}
      label="Screens"
      wide
      className="@container flex min-h-[300px] flex-col justify-between gap-6 px-6 pt-6 pb-6 md:px-8 md:pt-7 md:pb-[30px]"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-[9px]">
          <PenMark mark="icon" strokeWidth={6} className="w-[46px]" />
          <span className="font-serif text-[25px] leading-none tracking-[-0.01em]">
            Reader
          </span>
        </div>
        <p className="text-right text-[10.5px] leading-3.5 tracking-[0.14em] text-muted-foreground uppercase max-sm:hidden">
          The app, in frames, on sample data
        </p>
      </div>
      <h1 className="px-1.5 pb-3.5 font-serif text-[clamp(84px,19.4cqw,214px)] leading-[0.86] font-normal tracking-[-0.035em]">
        <DrawnWord>Screens</DrawnWord>
      </h1>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <p className="max-w-[520px] text-[16px] leading-[1.45] text-muted-foreground">
          Each frame runs the app itself, on books made for this page. Set the
          device, the paper and the data on the stage, and the frames follow.
        </p>
        <p className="flex shrink-0 items-center gap-3 self-end">
          <span className="font-serif text-[19px] leading-[1.1] whitespace-nowrap italic">
            Set the stage
          </span>
          <PenMark
            mark="manicule"
            strokeWidth={5.5}
            className="w-[58px] max-xl:rotate-90"
          />
        </p>
      </div>
    </Tile>
  );
}
