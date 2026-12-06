import { PlaceNav } from "@/components/AppNavigation";
import { HandUnderline } from "@/components/HandUnderline";
import { InkStrokes } from "@/components/InkStrokes";
import { PenMark } from "@/components/PenMark";
import {
  LineSpacingRow,
  TextSizeRow,
} from "@/components/appearance/ReadingControls";
import { InkChoices } from "@/components/appearance/settings-layout";
import { Switch as Toggle } from "@/components/ui/switch";
import {
  LIBRARY_FILTERS,
  type LibraryFilter,
} from "@/features/library/library-view";
import type { HighlightColor } from "@/lib/highlight-constants";
import type { ReaderSettings } from "@/types/reader.types";
import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Switch, Tile, TileHead } from "../bento";
import { FORCED_STATE_CLASS, twinStateRules } from "./force-state";
import { SAMPLE_SETTINGS } from "./sample";

type ControlState = "rest" | "hover" | "focus";

/**
 * In each row, the control a pointer would rest on, or the keyboard
 * reach: the state shows on it.
 */
const TARGETS: ((row: Element) => Element | null | undefined)[] = [
  (row) => row.querySelectorAll("nav a")[1],
  (row) => row.querySelector('[aria-label="Want to read"]'),
  (row) => row.querySelector('[aria-label="Green highlights"]'),
  (row) =>
    [...row.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Increase"),
    ),
  (row) => row.querySelector('[aria-label="1.8"]'),
  (row) => row.querySelector("[data-open-a-book]"),
  (row) => row.querySelector('[data-slot="switch"]'),
];

/** Links in a specimen stay on the page. */
function stayHere(event: MouseEvent) {
  if ((event.target as Element).closest("a")) event.preventDefault();
}

function Row({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[60px] items-center justify-between gap-4 border-b border-border last:border-b-0 [&>*]:min-w-0">
      {children}
    </div>
  );
}

/**
 * Controls: the app's own, at rest, under a pointer, and in the keyboard's
 * focus. The states are the app's CSS, applied to one control in each row
 * (force-state.ts); a pointer and the keyboard work on all of them too.
 */
export function ControlsTile() {
  const [state, setState] = useState<ControlState>("rest");
  const [settings, setSettings] = useState<ReaderSettings>(SAMPLE_SETTINGS);
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [inks, setInks] = useState<HighlightColor[]>([]);
  const [justify, setJustify] = useState(true);
  const rowsRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const rows = rowsRef.current;
    if (!rows || state === "rest") return;
    twinStateRules();
    const name = FORCED_STATE_CLASS[state];
    const targets = TARGETS.map((target) => target(rows)).filter(
      (target): target is Element => Boolean(target),
    );
    for (const target of targets) target.classList.add(name);
    return () => {
      for (const target of targets) target.classList.remove(name);
    };
  });

  const update = (next: Partial<ReaderSettings>) =>
    setSettings((last) => ({ ...last, ...next }));

  return (
    <Tile
      place={[1, 4, 14, 3]}
      label="Controls"
      className="flex min-h-[392px] flex-col justify-between gap-3 px-6 pt-6 pb-2 md:px-7 md:pt-7 md:pb-3.5"
    >
      <TileHead label="Controls">
        <Switch
          label="Show controls"
          value={state}
          options={[
            { id: "rest", label: "Rest" },
            { id: "hover", label: "Hover" },
            { id: "focus", label: "Focus" },
          ]}
          onChange={setState}
        />
      </TileHead>
      <div
        ref={rowsRef}
        data-control-state={state}
        className="flex flex-col"
        onClickCapture={stayHere}
      >
        <Row>
          <PlaceNav current="library" />
        </Row>
        <Row>
          <InkChoices
            label="Show"
            value={filter}
            options={LIBRARY_FILTERS.slice(0, 3)}
            onChange={setFilter}
          />
          <InkStrokes
            label="Filter by colour"
            size="small"
            dimOthers
            className="-mr-1 shrink-0"
            isChosen={(ink) => inks.includes(ink)}
            onChoose={(ink) =>
              setInks((last) =>
                last.includes(ink)
                  ? last.filter((chosen) => chosen !== ink)
                  : [...last, ink],
              )
            }
            nameOf={(ink) =>
              `${ink[0]!.toUpperCase()}${ink.slice(1)} highlights`
            }
          />
        </Row>
        <Row>
          <div className="w-full">
            <TextSizeRow settings={settings} onUpdateSettings={update} />
          </div>
        </Row>
        <Row>
          <div className="w-full">
            <LineSpacingRow settings={settings} onUpdateSettings={update} />
          </div>
        </Row>
        <Row>
          <div className="flex items-center gap-3">
            <PenMark
              mark="manicule"
              strokeWidth={6.5}
              className="w-[46px] shrink-0"
            />
            <button
              type="button"
              data-open-a-book=""
              className="rounded-sm py-2 text-[17px] leading-snug font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-secondary"
            >
              <HandUnderline seed="open-a-book">Open a book</HandUnderline>
            </button>
          </div>
          <Toggle
            aria-label="Justify"
            checked={justify}
            onCheckedChange={setJustify}
          />
        </Row>
      </div>
    </Tile>
  );
}
