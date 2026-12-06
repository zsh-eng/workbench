import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { CircleUser } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Switch, Tile, TileHead } from "../bento";
import { DEVICES } from "./frames";
import { ScreenFrame, useFrameState, WINDOW_BAR } from "./ScreenFrame";

/**
 * The account button's faces, drawn with the parts the app draws it with.
 * The app marks every state that needs the reader with the same dot; the
 * menu then says which.
 */
const FACES: { name: string; note: string; face: ReactNode }[] = [
  { name: "Signed in", note: "Up to date", face: <Initials /> },
  {
    name: "Signed out",
    note: "On this device",
    face: <CircleUser className="size-[26px]" strokeWidth={1.4} />,
  },
  {
    name: "Needs you",
    note: "Sign in again",
    face: (
      <>
        <Initials />
        <Dot />
      </>
    ),
  },
  {
    name: "Offline",
    note: "Your books are here",
    face: (
      <>
        <Initials />
        <Dot />
      </>
    ),
  },
];

function Initials() {
  return (
    <Avatar className="size-10 ring-1 ring-foreground/10">
      <AvatarFallback className="text-[14px]">AR</AvatarFallback>
    </Avatar>
  );
}

function Dot() {
  return (
    <span
      aria-hidden="true"
      className="absolute top-0 right-0 size-2.5 rounded-full bg-destructive ring-2 ring-secondary"
    />
  );
}

/**
 * The account: its faces, and the real menu open at the corner of a
 * window, signed in or out.
 */
export function AccountTile() {
  const [state, choose] = useFrameState("signed-in");
  return (
    <Tile
      place={[9, 4, 11, 4]}
      label="Account"
      className="flex flex-col gap-7 px-6 pt-6 md:px-7 md:pt-7 2xl:gap-0"
    >
      <TileHead label="Account">
        <Switch
          label="Account"
          value={state.id}
          options={[
            { id: "signed-in", label: "Signed in" },
            { id: "signed-out", label: "Signed out" },
          ]}
          onChange={choose}
        />
      </TileHead>
      <div className="flex min-h-0 flex-1 flex-col gap-7 2xl:flex-row 2xl:gap-4">
        <ul className="grid shrink-0 grid-cols-2 gap-x-4 gap-y-5 2xl:mt-[54px] 2xl:flex 2xl:w-[178px] 2xl:flex-col 2xl:gap-[22px]">
          {FACES.map((entry) => (
            <li key={entry.name} className="flex items-center gap-3">
              <span className="relative grid size-10 shrink-0 place-items-center">
                {entry.face}
              </span>
              <span className="flex min-w-0 flex-col gap-px">
                <span className="text-[13px] font-medium">{entry.name}</span>
                <span className="text-[11.5px] text-muted-foreground">
                  {entry.note}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <ScreenFrame
          frame="account"
          state={state}
          device="desktop"
          title="The account menu, open"
          // The menu, 288 px wide, opens under the button at the right of
          // the header, which ends 108 px in from the window's edge: the
          // crop is the button and the menu, with a little paper round them.
          crop={{ x: 872, y: 76, width: 312, height: 484 }}
          fade={["left", "right", "top", "bottom"]}
          fadeLength={20}
          className="w-full shrink-0 2xl:mt-[30px] 2xl:w-auto 2xl:flex-1"
        />
      </div>
    </Tile>
  );
}

/**
 * Settings: a window that runs off the tile, at a section of the rail. The
 * tile shows the rail and the section; the sample page runs off.
 */
export function SettingsTile() {
  const [state, choose] = useFrameState("paper");
  return (
    <Tile
      place={[9, 4, 15, 3]}
      label="Settings"
      className="flex max-h-[420px] flex-col gap-7 px-6 pt-6 md:px-7 md:pt-7 xl:max-h-none"
    >
      <TileHead label="Settings">
        <Switch
          label="Settings"
          value={state.id}
          options={[
            { id: "paper", label: "Paper" },
            { id: "type", label: "Type" },
            { id: "page", label: "Page" },
          ]}
          onChange={choose}
        />
      </TileHead>
      <div className="flex min-h-0 items-start">
        <ScreenFrame
          frame="settings"
          state={state}
          device="desktop"
          title="Settings, in a window"
          className="w-[175%] max-w-none shrink-0"
        />
      </div>
    </Tile>
  );
}

/**
 * A book arrives: the notice at the foot of a desktop window, or the sheet
 * at the foot of a phone. A choice plays the arrival again.
 */
export function ArrivalTile() {
  const [state, choose] = useFrameState("arrive");
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const phone = device === "phone";
  const { width, height } = DEVICES[device];
  return (
    <Tile
      place={[9, 4, 18, 3]}
      label="A book arrives"
      className="flex flex-col gap-6 px-6 pt-6 pb-6 md:px-7 md:pt-7 md:pb-7"
    >
      <TileHead label="A book arrives">
        <Switch
          label="Device"
          value={device}
          options={[
            { id: "desktop", label: "Desktop" },
            { id: "phone", label: "Phone" },
          ]}
          onChange={(next) => {
            setDevice(next);
            choose("arrive");
          }}
        />
      </TileHead>
      <div className="flex min-h-0 flex-1 items-end justify-center">
        <ScreenFrame
          frame="arrival"
          state={state}
          device={device}
          title={`A book arrives, on a ${device}`}
          crop={
            phone
              ? { x: 0, y: height - 480, width, height: 480 }
              : // The notice, 432 px wide, sits at the foot of the page's
                // column, which ends 108 px in from the window's edge.
                {
                  x: width - 600,
                  y: height + WINDOW_BAR - 330,
                  width: 600,
                  height: 330,
                }
          }
          fade={phone ? ["top"] : ["left", "top"]}
          fadeLength={phone ? 56 : 28}
          className={phone ? "w-[min(242px,60%)]" : "w-full"}
        />
      </div>
    </Tile>
  );
}
