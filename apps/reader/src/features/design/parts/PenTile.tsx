import { InkStrokes } from "@/components/InkStrokes";
import type { HighlightNib } from "@/features/reader/paper/paper-preference";
import {
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from "@/lib/highlight-constants";
import { getReadingFont } from "@/lib/reading-fonts";
import { cn } from "@/lib/utils";
import {
  DEFAULT_HAND,
  type HighlightMark,
  type PenHand,
} from "@zsh-eng/text-highlighter/pen";
import { useEffect, useState } from "react";
import { Caption, Switch, Tile, TileHead, TuneButton } from "../bento";
import { RulerSetting, TuneActions, TuneRow, useTune } from "../tune";
import { Marked, PenText, type Replay } from "./PenText";

const LORA = getReadingFont("lora").stack;

const NIBS: { id: HighlightNib; label: string }[] = [
  { id: "plain", label: "Plain" },
  { id: "chisel", label: "Chisel" },
  { id: "bullet", label: "Bullet" },
  { id: "fine", label: "Fine" },
];

const MARKS: { id: HighlightMark; label: string }[] = [
  { id: "highlight", label: "Highlight" },
  { id: "underline", label: "Underline" },
  { id: "strike", label: "Strike" },
];

const named = (ink: HighlightColor) =>
  `${ink[0]!.toUpperCase()}${ink.slice(1)}`;

type View = "nib" | "mark" | "ink";

const VIEWS: { id: View; label: string }[] = [
  { id: "nib", label: "Nib" },
  { id: "mark", label: "Mark" },
  { id: "ink", label: "Ink" },
];

interface Specimen {
  key: string;
  label: string;
  nib: HighlightNib;
  mark: HighlightMark;
  ink: HighlightColor;
}

/** The pen's choices side by side: its nibs, its marks, or its inks. */
function specimensOf(view: View): Specimen[] {
  const base = { nib: "chisel", mark: "highlight", ink: "yellow" } as const;
  if (view === "nib")
    return NIBS.map(({ id, label }) => ({ ...base, key: id, label, nib: id }));
  if (view === "mark")
    return MARKS.map(({ id, label }) => ({
      ...base,
      key: id,
      label,
      mark: id,
    }));
  return HIGHLIGHT_COLORS.map(({ name }) => ({
    ...base,
    key: name,
    label: named(name),
    ink: name,
  }));
}

/** The hand's values as rulers: what each changes, and how it reads. */
const HAND_SETTINGS: {
  key: keyof PenHand;
  name: string;
  min: number;
  max: number;
  step: number;
  text: (hand: PenHand) => string;
}[] = [
  {
    key: "edgeWave",
    name: "Edge",
    min: 0,
    max: 4,
    step: 0.1,
    text: (hand) => `${hand.edgeWave.toFixed(1)} px`,
  },
  {
    key: "overshootJitter",
    name: "Reach",
    min: 0,
    max: 6,
    step: 0.1,
    text: (hand) => `± ${hand.overshootJitter.toFixed(1)} px`,
  },
  {
    key: "chiselAngle",
    name: "Cut",
    min: 0,
    max: 40,
    step: 1,
    text: (hand) => `${hand.chiselAngle}° ± ${hand.chiselJitter}°`,
  },
  {
    key: "tilt",
    name: "Tilt",
    min: 0,
    max: 3,
    step: 0.1,
    text: (hand) => `± ${hand.tilt.toFixed(1)}°`,
  },
  {
    key: "pressure",
    name: "Pressure",
    min: 0,
    max: 4,
    step: 0.1,
    text: (hand) => `± ${hand.pressure.toFixed(1)} px`,
  },
  {
    key: "verticalPad",
    name: "Overlap",
    min: 0,
    max: 8,
    step: 0.1,
    text: (hand) => `${hand.verticalPad.toFixed(1)} px`,
  },
];

type DrawOn = "play" | "slow" | "still";

const DRAW_ON: { id: DrawOn; label: string }[] = [
  { id: "play", label: "Play" },
  { id: "slow", label: "Slow" },
  { id: "still", label: "Still" },
];

/** Slow plays the pen at a quarter of its pace. */
const RATES: Record<DrawOn, number> = { play: 1, slow: 0.25, still: 0 };

/**
 * The pen: the highlighter that marks the book, drawn by
 * `@zsh-eng/text-highlighter/pen` on the Reader's own marks. Its nibs,
 * marks and inks show side by side; Tune opens it to change the hand.
 */
export function PenTile() {
  const [view, setView] = useState<View>("nib");
  const tune = useTune();
  return (
    <Tile
      place={[1, 8, 4, 4]}
      label="The pen"
      wide
      className="@container flex flex-col gap-[22px] p-5 md:px-7 md:pt-7 md:pb-[22px]"
    >
      {tune.open ? (
        <PenTune tune={tune} />
      ) : (
        <>
          <TileHead label="The pen">
            <Switch
              label="Show the pen’s"
              value={view}
              options={VIEWS}
              onChange={setView}
            />
            <TuneButton ref={tune.tuneRef} onClick={tune.openTune} />
          </TileHead>
          <div
            data-pen-view={view}
            className="grid min-h-0 flex-1 grid-cols-2 gap-3 md:grid-cols-[repeat(var(--count),minmax(0,1fr))] md:gap-4"
            style={{ "--count": view === "mark" ? 3 : 4 } as never}
          >
            {specimensOf(view).map((specimen) => (
              <figure
                key={specimen.key}
                className="flex min-h-0 min-w-0 flex-col gap-3"
              >
                <PenText
                  nib={specimen.nib}
                  mark={specimen.mark}
                  className="h-[230px] min-h-0 overflow-hidden rounded-[20px] bg-background pt-6 pl-5 text-[40px] leading-[64px] whitespace-nowrap md:h-[300px] md:text-[48px] md:leading-[80px] xl:h-auto xl:flex-1 xl:pt-[52px] xl:pl-6 xl:text-[min(60px,5.73cqw)] xl:leading-[1.63]"
                  style={{ fontFamily: LORA }}
                >
                  <span aria-hidden="true">
                    treasured
                    <br />
                    <Marked ink={specimen.ink}>wealth</Marked> of
                    <br />
                    the world
                  </span>
                </PenText>
                <figcaption>
                  <Caption>{specimen.label}</Caption>
                </figcaption>
              </figure>
            ))}
          </div>
        </>
      )}
    </Tile>
  );
}

/**
 * The pen opened to tune: a passage marked as the settings say, the nibs
 * under it, and at the right the hand, the ink, the mark and the pen's
 * pace. Each value goes to the real pen, which draws the passage again.
 */
function PenTune({ tune }: { tune: ReturnType<typeof useTune> }) {
  const [hand, setHand] = useState<PenHand>({ ...DEFAULT_HAND });
  const [nib, setNib] = useState<HighlightNib>("chisel");
  const [ink, setInk] = useState<HighlightColor>("yellow");
  const [mark, setMark] = useState<HighlightMark>("highlight");
  const [drawOn, setDrawOn] = useState<DrawOn>("play");
  const [replay, setReplay] = useState<Replay>({ nonce: 0, rate: 1 });
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setReplay(last => last.nonce === 0 ? {nonce:1,rate:1} : last);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const chooseDrawOn = (next: DrawOn) => {
    setDrawOn(next);
    if (next !== "still")
      setReplay((last) => ({ nonce: last.nonce + 1, rate: RATES[next] }));
  };

  return (
    <div
      ref={tune.panelRef}
      role="region"
      aria-label="Tune the pen"
      onKeyDown={tune.onKeyDown}
      className="flex min-h-0 flex-1 flex-col gap-6"
    >
      <TileHead label="The pen">
        <TuneActions
          values={() => JSON.stringify({ nib, mark, ink, hand }, null, 2)}
          onReset={() => setHand({ ...DEFAULT_HAND })}
          onDone={tune.close}
        />
      </TileHead>
      <div className="grid min-h-0 flex-1 gap-7 xl:grid-cols-[minmax(0,1.18fr)_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col gap-4">
          <PenText
            nib={nib}
            mark={mark}
            hand={hand}
            replay={drawOn === "still" ? undefined : replay}
            className="flex min-h-[220px] flex-1 flex-col justify-center rounded-[20px] bg-background px-6 py-7 text-[19px] leading-[1.75] md:px-10 md:text-[22px] md:leading-[38px]"
            style={{ fontFamily: LORA }}
          >
            <p>
              <Marked ink={ink} id="tune-a">
                Books are the treasured wealth of the world and the fit
                inheritance of generations and nations.
              </Marked>{" "}
              Books,{" "}
              <Marked ink="blue" id="tune-b">
                the oldest and the best,
              </Marked>{" "}
              stand naturally and rightfully on the shelves of every cottage.
            </p>
          </PenText>
          <div
            role="group"
            aria-label="Nib"
            className="grid grid-cols-4 gap-2 sm:gap-3"
          >
            {NIBS.map((option) => {
              const chosen = option.id === nib;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => setNib(option.id)}
                  className="group flex cursor-pointer flex-col items-center gap-[9px] rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <PenText
                    as="span"
                    nib={option.id}
                    mark={mark}
                    hand={hand}
                    className="flex h-14 w-full items-center justify-center rounded-xl bg-background text-[18px] transition-colors duration-150"
                  >
                    <span aria-hidden="true">
                      <Marked ink={ink}>
                        <span className="text-transparent">highlight</span>
                      </Marked>
                    </span>
                  </PenText>
                  <span
                    className={cn(
                      "text-[12.5px] leading-tight transition-colors duration-150",
                      chosen
                        ? "font-medium text-foreground"
                        : "text-muted-foreground group-hover:text-foreground",
                    )}
                  >
                    <span className={cn(chosen && "highlighter-underline")}>
                      {option.label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex min-w-0 flex-col justify-between gap-6">
          <div>
            <h3 className="mb-2.5 text-[10.5px] leading-3.5 font-normal tracking-[0.14em] text-muted-foreground uppercase">
              The hand
            </h3>
            {HAND_SETTINGS.map((setting) => (
              <RulerSetting
                key={setting.key}
                name={setting.name}
                value={hand[setting.key]}
                min={setting.min}
                max={setting.max}
                step={setting.step}
                valueText={setting.text(hand)}
                onChange={(value) =>
                  setHand((last) => ({ ...last, [setting.key]: value }))
                }
              />
            ))}
          </div>
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <TuneRow name="Ink">
              <InkStrokes
                label="Ink"
                className="-my-2 -mr-1"
                isChosen={(choice) => choice === ink}
                onChoose={setInk}
                nameOf={(choice) => `${named(choice)} ink`}
              />
            </TuneRow>
            <TuneRow name="Mark">
              <Switch
                label="Mark"
                value={mark}
                options={MARKS}
                onChange={setMark}
                className="text-sm"
              />
            </TuneRow>
            <TuneRow name="Draw on">
              <Switch
                label="Draw on"
                value={drawOn}
                options={DRAW_ON}
                onChange={chooseDrawOn}
                className="text-sm"
              />
            </TuneRow>
          </div>
        </div>
      </div>
    </div>
  );
}
