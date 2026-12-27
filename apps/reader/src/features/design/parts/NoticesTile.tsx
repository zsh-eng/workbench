import { showUndoToast } from "@/components/UndoToast";
import { showLiftToast } from "@/components/ui/lift-toast";
import { DeviceModel } from "@/features/devices/DeviceModel";
import { showSamplePlace } from "../sample-place";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Tile, TileHead } from "../bento";
import { WALDEN_PAGES } from "./sample";

const DEVICES = [
  ["macbook", "MacBook"],
  ["iphone", "iPhone"],
  ["ipad", "iPad"],
  ["phone", "Phone"],
  ["tablet", "Tablet"],
  ["laptop", "Laptop"],
  ["other", "Other device"],
] as const;

const arrow =
  "grid size-11 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground";
const control =
  "cursor-pointer rounded-full bg-background px-4 py-2.5 text-[13px] font-medium hover:underline";

/** Play only on request. The real notice takes the same edge it does in Reader. */
export function NoticesTile() {
  const [index, setIndex] = useState(0);
  const [nonce, replay] = useState(0);
  const [page, setPage] = useState(WALDEN_PAGES.current);
  const [kind, label] = DEVICES[index]!;
  const active = useRef<{ dismiss: () => void } | null>(null);
  useEffect(() => () => active.current?.dismiss(), []);
  function change(step: number) {
    active.current?.dismiss();
    setIndex((index + step + DEVICES.length) % DEVICES.length);
    replay(nonce + 1);
    setPage(WALDEN_PAGES.current);
  }
  function resume(offer: boolean) {
    const other = 138;
    setPage(offer ? WALDEN_PAGES.current : other);
    active.current = showSamplePlace(kind, offer ? other : undefined, () =>
      setPage(offer ? other : WALDEN_PAGES.current),
    );
  }
  function deleted() {
    const notice = showUndoToast({ message: "Note deleted", onUndo: () => notice.done() });
    active.current = notice;
  }
  return (
    <Tile
      place={[9, 4, 8, 4]}
      label="Notices"
      className="flex min-h-[452px] flex-col gap-5 p-6 md:p-7"
    >
      <TileHead label="Notices">
        <button
          type="button"
          className="-my-3 flex cursor-pointer items-center gap-1.5 py-3 text-[12.5px] text-muted-foreground hover:text-foreground"
          onClick={() => change(0)}
        >
          <RotateCcw size={13} /> Replay
        </button>
      </TileHead>
      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        <div className="flex w-full items-center justify-between">
          <button
            type="button"
            aria-label="Previous device"
            className={arrow}
            onClick={() => change(-1)}
          >
            <ChevronLeft size={22} />
          </button>
          <DeviceModel
            key={nonce}
            className="size-[min(124px,36vw)] [&_svg]:size-16"
            kind={kind}
            motion="preview"
          />
          <button
            type="button"
            aria-label="Next device"
            className={arrow}
            onClick={() => change(1)}
          >
            <ChevronRight size={22} />
          </button>
        </div>
        <div className="text-center" aria-live="polite">
          <p className="font-serif text-[31px] leading-tight">{label}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">Walden · p. {page}</p>
        </div>
      </div>
      <div
        className="mx-auto grid max-w-[320px] grid-cols-2 gap-2"
        role="group"
        aria-label="Show a notice"
      >
        <button type="button" className={control} onClick={() => resume(false)}>
          Resume
        </button>
        <button type="button" className={control} onClick={() => resume(true)}>
          Continue
        </button>
        <button type="button" className={control} onClick={deleted}>
          Note deleted
        </button>
        <button
          type="button"
          className={control}
          onClick={() => {
            active.current = showLiftToast({ message: "Reader is ready offline." });
          }}
        >
          Offline
        </button>
      </div>
    </Tile>
  );
}
