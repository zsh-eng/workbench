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
  { id: "menu", label: "Menu" },
  { id: "preview", label: "Preview" },
  { id: "empty", label: "Empty" },
] as const;

/** The Library: a shelf of sample books, searched, down to one, or none. */
export function LibraryTile() {
  const [state, choose] = useFrameState("shelf");
  // Like the Library, a touch device uses a long press instead of the pointer menu.
  const pointer = window.matchMedia("(hover: hover)").matches;
  const choices = LIBRARY_STATES.filter((option) => option.id !== "menu" || pointer);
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
        options={choices}
        onChange={choose}
        className="flex-wrap justify-center gap-y-4"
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
        <Switch label={label} value={state.id} options={states} onChange={choose} />
      </TileHead>
      <div className="flex min-h-0 items-start">
        <StageScreen frame={frame} state={state} title={title} />
      </div>
    </Tile>
  );
}

/** The three views of Highlights. */
export function HighlightsTile() {
  return (
    <RunOffTile
      place={[1, 4, 15, 6]}
      label="Highlights"
      frame="highlights"
      title="Highlights"
      states={[
        { id: "books", label: "Books" },
        { id: "passages", label: "Passages" },
        { id: "recent", label: "Recent" },
      ]}
    />
  );
}

/** The three views of the Journal, using the same books and reading history. */
export function JournalTile() {
  return (
    <RunOffTile
      place={[5, 4, 15, 6]}
      label="Journal"
      frame="sessions"
      title="Journal"
      states={[
        { id: "timeline", label: "Timeline" },
        { id: "month", label: "Statistics" },
        { id: "books", label: "Books" },
      ]}
    />
  );
}
