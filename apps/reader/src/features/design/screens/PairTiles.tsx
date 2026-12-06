import { Switch, Tile, TileHead } from "../bento";
import { partnerOf } from "./frames";
import { ScreenFrame, useFrameState } from "./ScreenFrame";
import { useStage } from "./stage";

const READER_STATES = [
  { id: "page", label: "Page" },
  { id: "selection", label: "Selection" },
  { id: "contents", label: "Contents" },
  { id: "search", label: "Search" },
  { id: "bars-hidden", label: "Bars hidden" },
] as const;

/**
 * The Reader: one book at one page, in a window on the stage's paper and on
 * a phone on its partner, the phone over the window's corner. Both take
 * the state chosen.
 */
export function ReaderTile() {
  const [state, choose] = useFrameState("page");
  const { frame } = useStage();
  return (
    <Tile
      place={[5, 8, 4, 7]}
      label="The Reader"
      wide
      className="flex flex-col gap-7 p-6 md:p-7"
    >
      <TileHead label="The Reader">
        <Switch
          label="Reader"
          value={state.id}
          options={READER_STATES}
          onChange={choose}
          className="max-sm:flex-wrap max-sm:gap-y-1"
        />
      </TileHead>
      <div className="grid grid-cols-1">
        <ScreenFrame
          frame="reader"
          state={state}
          device="desktop"
          title="The Reader, in a window"
          className="col-start-1 row-start-1 w-full self-start md:w-[79%] xl:w-[828px] xl:max-w-none"
        />
        <ScreenFrame
          frame="reader"
          state={state}
          device="phone"
          paper={partnerOf(frame.paper)}
          title="The Reader, on a phone"
          className="col-start-1 row-start-1 mt-[38%] w-[44%] self-start justify-self-end md:mt-[166px] md:w-[27.5%] xl:row-end-3 xl:w-[288px]"
        />
        <div className="col-start-1 row-start-2 mt-8 flex flex-col gap-1.5 xl:max-w-[58%]">
          <p className="font-serif text-2xl leading-[1.2] italic">
            One page, on each device and each paper
          </p>
          <p className="text-sm leading-[1.45] text-muted-foreground">
            The window and the phone open the same book at the same page. The
            phone takes the other paper of the pair, so each mark shows by day
            and by night. Both follow the stage’s text size.
          </p>
        </div>
      </div>
    </Tile>
  );
}

/**
 * Home, as a new reader first sees it: a window on the stage's paper in
 * front, one on its partner behind. Both run off the tile's foot.
 */
export function HomeTile() {
  const [state] = useFrameState("new-reader");
  const { frame } = useStage();
  return (
    <Tile
      place={[1, 8, 11, 4]}
      label="Home, for a new reader"
      wide
      className="flex flex-col gap-[22px] px-6 pt-6 md:px-7 md:pt-7"
    >
      <TileHead label="Home, for a new reader" />
      <div className="relative aspect-[1048/430] xl:aspect-auto xl:flex-1">
        <ScreenFrame
          frame="home"
          state={state}
          device="desktop"
          paper={partnerOf(frame.paper)}
          title="Home, in a window behind"
          className="absolute top-0 left-[26%] w-[74%] xl:w-[776px]"
        />
        <ScreenFrame
          frame="home"
          state={state}
          device="desktop"
          title="Home, in a window in front"
          className="absolute top-7 left-0 w-[67%] xl:w-[702px]"
        />
      </div>
    </Tile>
  );
}
