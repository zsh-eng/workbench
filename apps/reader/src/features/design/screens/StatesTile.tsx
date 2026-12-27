import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { Switch, Tile, TileHead } from "../bento";
import type { ScreenId, SpecimenId } from "./frames";
import { ScreenFrame } from "./ScreenFrame";

interface Mini {
  frame: ScreenId | SpecimenId;
  state: string;
  name: string;
  note: string;
}

/**
 * Each state small, side by side. The Library's states run the Library on
 * the frame's books; the Reader's are its specimens: its bars and notices
 * on a still page. There is no Sync set: Sync has no specimens to show.
 */
const SETS = {
  library: {
    label: "Library",
    minis: [
      {
        frame: "library",
        state: "empty",
        name: "Empty",
        note: "The first visit",
      },
      {
        frame: "library",
        state: "shelf",
        name: "A shelf",
        note: "The sample books",
      },
      {
        frame: "library",
        state: "adding",
        name: "Adding",
        note: "Files on their way in",
      },
      {
        frame: "library",
        state: "arrived",
        name: "Arrived",
        note: "The sheet, on a phone",
      },
      {
        frame: "library",
        state: "not-a-book",
        name: "Not a book",
        note: "A file Reader cannot open",
      },
      {
        frame: "library",
        state: "no-room",
        name: "No room",
        note: "The disk is full",
      },
      {
        frame: "library",
        state: "offline",
        name: "Offline",
        note: "Every book still opens",
      },
      {
        frame: "library",
        state: "no-match",
        name: "No match",
        note: "A search with no result",
      },
    ],
  },
  reader: {
    label: "Reader",
    minis: [
      {
        frame: "chrome",
        state: "start",
        name: "Start reading",
        note: "A book’s first page",
      },
      {
        frame: "chrome",
        state: "finish",
        name: "Last page",
        note: "The end of a book",
      },
      {
        frame: "chrome",
        state: "again",
        name: "Set aside",
        note: "A book put down",
      },
      {
        frame: "chrome",
        state: "handoff",
        name: "Newer position",
        note: "Continue from your iPad",
      },
      {
        frame: "chrome",
        state: "error",
        name: "Save error",
        note: "Status not saved",
      },
      {
        frame: "feedback",
        state: "status",
        name: "Status saved",
        note: "Added to Reading",
      },
      {
        frame: "feedback",
        state: "undo",
        name: "Undo",
        note: "A deleted note",
      },
      {
        frame: "feedback",
        state: "finished",
        name: "Finished",
        note: "Marked as finished",
      },
    ],
  },
} as const satisfies Record<string, { label: string; minis: readonly Mini[] }>;

type SetId = keyof typeof SETS;

/**
 * A phone made short, so a strip of them shows each screen's top and the
 * sheet or notice at its foot.
 */
const MINI_SIZE = { width: 390, height: 534 };

/** Every state of the Library, or of the Reader, as a strip of small phones. */
export function StatesTile() {
  const [set, setSet] = useState<SetId>("library");
  const { label, minis } = SETS[set];
  const [nonce, setNonce] = useState(0);
  return (
    <Tile
      place={[1, 12, 21, 3]}
      label={`${label} states`}
      wide
      className="flex flex-col gap-[22px] p-6 md:p-7"
    >
      <TileHead label={`${label} states`}>
        <Switch
          label="States"
          value={set}
          options={(Object.keys(SETS) as SetId[]).map((id) => ({
            id,
            label: SETS[id].label,
          }))}
          onChange={setSet}
        />
        {set === "reader" && (
          <button
            type="button"
            className="-my-3 flex cursor-pointer items-center gap-1.5 py-3 text-[12.5px] text-muted-foreground hover:text-foreground"
            onClick={() => setNonce(nonce + 1)}
          >
            <RotateCcw size={13} /> Replay
          </button>
        )}
      </TileHead>
      <ol className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-4 xl:min-h-0 xl:flex-1 xl:grid-cols-8 xl:grid-rows-[minmax(0,auto)] xl:content-center xl:gap-5">
        {minis.map((mini) => (
          // Each set is its own frames: a frame runs one screen.
          <li
            key={`${mini.frame}:${mini.state}`}
            className="flex min-w-0 flex-col gap-3 xl:min-h-0"
          >
            {/* The phone keeps its proportions, and its name stays under it.
                On a wide screen the row is centred in the tile, and a row
                too tall for the tile makes each phone smaller. */}
            <ScreenFrame
              frame={mini.frame}
              state={{ id: mini.state, nonce }}
              device="phone"
              size={MINI_SIZE}
              title={`${mini.name}: ${mini.note}`}
              fit="contain"
              className="aspect-[390/534] xl:min-h-0"
            />
            <div className="flex flex-col gap-px px-1">
              <span className="font-serif text-[17px] leading-[1.2]">{mini.name}</span>
              <span className="text-xs text-muted-foreground">{mini.note}</span>
            </div>
          </li>
        ))}
      </ol>
    </Tile>
  );
}
