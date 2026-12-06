import { Switch, Tile, TileHead } from "../bento";
import { DEVICES, type ScreenId } from "./frames";
import { ScreenFrame, useFrameState, type FrameState } from "./ScreenFrame";
import { useStage } from "./stage";

/**
 * How wide a screen stands in a tall tile, by the stage's device: a phone
 * and a tablet whole, a desktop's window wider than the tile, so its left
 * side is shown at a size that reads.
 */
const STAGE_WIDTHS = {
  phone: "mx-auto w-full max-w-[356px]",
  tablet: "mx-auto w-full max-w-[470px]",
  desktop: "w-[150%] max-w-none shrink-0",
} as const;

/** A screen on the stage's device. */
function StageScreen({
  frame,
  state,
  title,
}: {
  frame: ScreenId;
  state: FrameState;
  title: string;
}) {
  const { device } = useStage();
  return (
    <ScreenFrame
      frame={frame}
      state={state}
      device={device}
      title={`${title}, on a ${DEVICES[device].label.toLowerCase()}`}
      className={STAGE_WIDTHS[device]}
    />
  );
}

const LIBRARY_STATES = [
  { id: "shelf", label: "Shelf" },
  { id: "search", label: "Search" },
  { id: "one-book", label: "One book" },
  { id: "empty", label: "Empty" },
] as const;

/** The Library: a shelf of sample books, searched, down to one, or none. */
export function LibraryTile() {
  const [state, choose] = useFrameState("shelf");
  return (
    <Tile
      place={[1, 4, 4, 7]}
      label="Library"
      className="flex flex-col gap-6 px-6 pt-6 pb-5 md:px-7 md:pt-7"
    >
      <TileHead label="Library" />
      <div className="flex min-h-0 flex-1 items-start">
        <StageScreen frame="library" state={state} title="The Library" />
      </div>
      <Switch
        label="Library"
        value={state.id}
        options={LIBRARY_STATES}
        onChange={choose}
        className="justify-center"
      />
    </Tile>
  );
}

/**
 * A tile whose screen runs off its foot: its name and switch at the top,
 * the screen below them, cut by the tile's edge.
 */
function RunOffTile({
  place,
  label,
  frame,
  title,
  states,
}: {
  place: readonly [number, number, number, number];
  label: string;
  frame: ScreenId;
  title: string;
  states: readonly { id: string; label: string }[];
}) {
  const [state, choose] = useFrameState(states[0]!.id);
  return (
    <Tile
      place={place}
      label={label}
      className="flex max-h-[620px] flex-col gap-9 px-6 pt-6 md:px-7 md:pt-7 xl:max-h-none"
    >
      <TileHead label={label}>
        <Switch
          label={label}
          value={state.id}
          options={states}
          onChange={choose}
        />
      </TileHead>
      <div className="flex min-h-0 items-start">
        <StageScreen frame={frame} state={state} title={title} />
      </div>
    </Tile>
  );
}

/** Highlights: every passage kept, in each ink or one; or none yet. */
export function HighlightsTile() {
  return (
    <RunOffTile
      place={[1, 4, 15, 6]}
      label="Highlights"
      frame="highlights"
      title="Highlights"
      states={[
        { id: "all", label: "All" },
        { id: "one-ink", label: "One ink" },
        { id: "empty", label: "Empty" },
      ]}
    />
  );
}

/** Sessions: a month of reading, a first week, or none. */
export function SessionsTile() {
  return (
    <RunOffTile
      place={[5, 4, 15, 6]}
      label="Sessions"
      frame="sessions"
      title="Reading sessions"
      states={[
        { id: "month", label: "A full month" },
        { id: "first-week", label: "First week" },
        { id: "empty", label: "Empty" },
      ]}
    />
  );
}
