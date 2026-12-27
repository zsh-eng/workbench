import { cn } from "@/lib/utils";
import { useState } from "react";
import { Switch, Tile, TileHead } from "../bento";
import { useFitScale } from "../fit";
import { SamplePanel, SHEET_PAGES, SheetSurface, type SheetPage } from "./sheets";

/** A sheet as a phone shows it, 390 px wide, drawn here at three quarters. */
const SHEET = { width: 390, height: 560, scale: 0.75 };
const CARD = {
  width: SHEET.width * SHEET.scale,
  height: SHEET.height * SHEET.scale,
};
/** The fan on the board, 824 px wide: the chosen sheet in front, two either side. */
const STAGE_WIDTH = 824;
const PLACES = {
  front: { left: 266, top: 24, turn: 0, z: 3 },
  left: { left: 36, top: 50, turn: -4, z: 2 },
  right: { left: 498, top: 42, turn: 4, z: 2 },
  back: { left: 266, top: 64, turn: 0, z: 1 },
} as const;
/** A narrow tile shows the chosen sheet alone. */
const NARROW_WIDTH = 340;

/**
 * Sheets: the Reader's own panels on the sample book, fanned. The chosen
 * one lies in front and takes the keyboard; the others wait behind it.
 */
export function SheetsTile() {
  const [chosen, setChosen] = useState<SheetPage>("settings");
  const [stageRef, wide] = useFitScale<HTMLDivElement>(STAGE_WIDTH, 0, 1);
  const narrow = wide > 0 && wide < 0.6;
  const scale = narrow ? Math.min(1.15, (wide * STAGE_WIDTH) / NARROW_WIDTH) : wide;
  const others = SHEET_PAGES.filter((page) => page.id !== chosen);
  const placeOf = (page: SheetPage) =>
    page === chosen
      ? PLACES.front
      : page === others[1]!.id
        ? PLACES.left
        : page === others[2]!.id
          ? PLACES.right
          : PLACES.back;
  return (
    <Tile
      place={[1, 8, 21, 3]}
      label="Sheets"
      className="flex min-h-[392px] flex-col gap-4 p-6 md:p-7"
    >
      <TileHead label="Sheets">
        <Switch
          className="max-[380px]:gap-2 max-[380px]:text-[12px]"
          label="Sheet in front"
          value={chosen}
          options={SHEET_PAGES}
          onChange={setChosen}
        />
      </TileHead>
      <div
        ref={stageRef}
        className="relative -mx-6 -mb-6 h-[400px] min-h-0 md:-mx-7 md:-mb-7 xl:h-auto xl:flex-1"
      >
        <div
          className="absolute top-0 left-1/2 origin-top"
          style={{
            width: narrow ? NARROW_WIDTH : STAGE_WIDTH,
            transform: `translateX(-50%) scale(${scale})`,
            visibility: scale ? undefined : "hidden",
          }}
        >
          {SHEET_PAGES.map(({ id, label }) => {
            const place = placeOf(id);
            const front = id === chosen;
            return (
              <div
                key={id}
                inert={!front}
                aria-label={front ? `${label} sheet` : undefined}
                role={front ? "group" : undefined}
                className={cn(
                  "absolute transition-[left,top,rotate] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                  narrow && !front && "hidden",
                )}
                style={{
                  width: CARD.width,
                  height: CARD.height,
                  left: narrow ? (NARROW_WIDTH - CARD.width) / 2 : place.left,
                  top: narrow ? 24 : place.top,
                  rotate: `${place.turn}deg`,
                  zIndex: place.z,
                }}
              >
                <SheetSurface
                  page={id}
                  className="origin-top-left"
                  style={{
                    width: SHEET.width,
                    height: SHEET.height,
                    transform: `scale(${SHEET.scale})`,
                  }}
                >
                  <SamplePanel page={id} />
                </SheetSurface>
              </div>
            );
          })}
        </div>
      </div>
    </Tile>
  );
}
